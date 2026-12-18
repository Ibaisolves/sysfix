if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

const toastEl = document.getElementById("toast");
function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toastEl.classList.remove("show"), 1800);
}

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showToast("Comandos copiados"));
    return;
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand("copy");
  ta.remove();
  showToast("Comandos copiados");
}

// Pestañas
const tabs = document.querySelectorAll(".tab");
const panels = document.querySelectorAll(".panel");
function openTab(target) {
  tabs.forEach((t) => {
    const active = t.dataset.tab === target;
    t.classList.toggle("active", active);
    t.setAttribute("aria-selected", active ? "true" : "false");
  });
  panels.forEach((p) => p.classList.toggle("active", p.id === `tab-${target}`));
}
tabs.forEach((tab) => tab.addEventListener("click", () => openTab(tab.dataset.tab)));

// Base de conocimiento (problemas habituales + motor)
const RULES = [
  {
    id: "dhcp-ip",
    area: "RED",
    env: "network",
    title: "Sin IP / APIPA 169.254 / Sin internet",
    summary: "Enlace caído, DHCP sin respuesta o VLAN mal asignada.",
    match: ["sin ip", "169.254", "apipa", "dhcp", "no hay internet", "cable", "ethernet", "enlace caído"],
    confidence: "Alta",
    questions: ["¿Hay luz de enlace en el switch/NIC?", "¿Tiene IP APIPA 169.254.x.x?"],
    steps: [
      "Revisa cable, puerto del switch y estado UP de la interfaz.",
      "Comprueba IP asignada, puerta de enlace predeterminada y tabla de rutas.",
      "Renueva concesión DHCP o contrasta IP estática/VLAN."
    ],
    commands: "ip -br a\nip r\ndhclient -r && dhclient # o nmcli con up <perfil>"
  },
  {
    id: "dns",
    area: "DNS",
    env: "network",
    title: "Hay red pero no cargan webs (DNS)",
    summary: "Ping a IP funciona, pero falla la resolución de dominios.",
    match: ["dns", "no resuelve", "nxdomain", "nombre", "internet pero no carga", "resolv"],
    confidence: "Alta",
    questions: ["¿Hace ping a 1.1.1.1 o 8.8.8.8 pero falla con dominios?"],
    steps: [
      "Distingue fallo de salida (IP pública) vs fallo de resolución (dominio).",
      "Consulta directamente un resolver conocido y revisa resolvectl / /etc/resolv.conf.",
      "Limpia caché DNS si hubo cambios recientes de registros."
    ],
    commands: "ping -c 2 1.1.1.1\nnslookup ejemplo.com 1.1.1.1\nresolvectl status"
  },
  {
    id: "ssh",
    area: "ACCESO",
    env: "linux",
    title: "SSH Connection refused / Timeout",
    summary: "Puerto 22 cerrado, servicio caído o firewall bloqueando.",
    match: ["ssh", "connection refused", "timeout", "puerto 22", "permiso denegado", "auth"],
    confidence: "Alta",
    questions: ["¿Funciona el ping a la IP?", "¿Cambió el puerto o el firewall bloquea 22/TCP?"],
    steps: [
      "Verifica conectividad de capa 3 con ping y ruta hacia el host.",
      "Comprueba si el servicio sshd está activo y escuchando en el puerto esperado.",
      "Revisa firewall (UFW / nftables / MikroTik) y permisos de ~/.ssh/authorized_keys."
    ],
    commands: "ping -c 3 <IP>\nssh -vvv <usuario>@<IP>\nsystemctl status ssh --no-pager\nss -tlnp | grep 22"
  },
  {
    id: "mikrotik",
    area: "MIKROTIK",
    env: "network",
    title: "RouterOS: VLAN, bridge o NAT sin salida",
    summary: "Tráfico local OK, pero falla masquerade, rutas o PVID.",
    match: ["mikrotik", "routeros", "vlan", "bridge", "nat", "masquerade", "winbox", "firewall rule", "pppoe"],
    confidence: "Alta",
    questions: ["¿Llega tráfico al gateway local?", "¿Está activa la regla srcnat/masquerade en la interfaz WAN?"],
    steps: [
      "Revisa direcciones IP, rutas activas y estado de interfaces/bridges.",
      "Comprueba filtrado de VLAN en /interface bridge vlan y asignaciones PVID.",
      "Verifica reglas NAT y contador de paquetes en /ip firewall nat."
    ],
    commands: "/ip address print\n/ip route print\n/ip firewall nat print stats\n/interface bridge vlan print"
  },
  {
    id: "disk-lvm",
    area: "STORAGE",
    env: "storage",
    title: "Disco lleno / Inodos / LVM o RAID degradado",
    summary: "Fallo de escritura, logs saturados o volumen sin espacio.",
    match: ["disco", "espacio", "lleno", "100%", "lvm", "raid", "mdadm", "inodo", "lectura", "i/o"],
    confidence: "Media-Alta",
    questions: ["¿Está lleno el filesystem (df -h) o los inodos (df -i)?", "¿Hay algún array degradado?"],
    steps: [
      "Revisa ocupación de discos e inodos antes de reiniciar servicios.",
      "Localiza directorios grandes y logs descontrolados.",
      "Verifica estado de volúmenes LVM y arrays RAID."
    ],
    commands: "df -hT && df -i\ndu -xhd1 /var/log 2>/dev/null | sort -h\ncat /proc/mdstat; vgs; lvs"
  },
  {
    id: "service-boot",
    area: "SERVICIOS",
    env: "containers",
    title: "Servicio o contenedor caído / 502 / OOM",
    summary: "Unidad en failed, contenedor reiniciando o memoria agotada.",
    match: ["servicio", "caído", "no arranca", "failed", "502", "503", "nginx", "docker", "contenedor", "oom"],
    confidence: "Media-Alta",
    questions: ["¿Qué dice el último log del servicio?", "¿Hubo agotamiento de RAM?"],
    steps: [
      "Inspecciona unidades fallidas y logs recientes con contexto.",
      "Comprueba RAM/swap libre y procesos en estado zombie o alto CPU.",
      "Valida configuración antes de recargar o reiniciar."
    ],
    commands: "systemctl status --failed\njournalctl -u <servicio> -n 60 --no-pager\nfree -h && docker ps -a"
  },
  {
    id: "windows-rdp",
    area: "WINDOWS",
    env: "windows",
    title: "Windows: RDP (3389) o carpeta SMB no responde",
    summary: "Bloqueo por perfil de red, servicio detenido o caché DNS.",
    match: ["windows", "rdp", "3389", "smb", "carpeta compartida", "active directory", "bsod", "pantallazo"],
    confidence: "Media",
    questions: ["¿Falla por nombre NetBIOS o también por IP?", "¿Bloquea el perfil de red (Público/Privado)?"],
    steps: [
      "Comprueba adaptador, puerta de enlace y caché DNS de Windows.",
      "Verifica servicios TermService / LanmanServer y regla de firewall.",
      "Revisa Visor de eventos (Sistema / Aplicación) en la hora exacta del fallo."
    ],
    commands: "ipconfig /all && ipconfig /flushdns\nTest-NetConnection <IP> -Port 3389\nGet-SmbShare"
  },
  {
    id: "app-crash",
    area: "APPS",
    env: "apps",
    title: "App se cierra, no abre o pantalla en blanco",
    summary: "Caché corrupta, bucle de actualización, permisos o crash de proceso.",
    match: ["app", "aplicacion", "aplicación", "se cierra", "no abre", "pantalla negra", "pantalla en blanco", "cache", "caché", "actualización", "actualizacion", "crash", "sesión caducada", "permisos"],
    confidence: "Alta",
    questions: ["¿Empezó justo tras actualizar la app o el sistema?", "¿Ocurre en todos los usuarios/dispositivos o solo en uno?"],
    steps: [
      "Reinicia completamente el proceso o servicio asociado antes de reinstalar.",
      "Revisa los logs recientes de la aplicación para localizar la excepción exacta.",
      "Limpia caché/datos temporales (sin borrar configuraciones críticas) y verifica permisos.",
      "Comprueba versión, dependencias y si hay alguna actualización pendiente."
    ],
    commands: "# Linux\nsystemctl --failed\njournalctl -u <app> -n 50 --no-pager\nflatpak list || snap list\n\n# Windows (PowerShell)\ntasklist /fi \"imagename eq <proceso.exe>\"\nGet-WinEvent -LogName Application -MaxEvents 20"
  }
];

const PLAYBOOKS = [
  { area: "Red", title: "Estado rápido de interfaces y rutas", cmd: "ip -br a && ip r && ss -tulpn" },
  { area: "MikroTik", title: "Rutas, NAT y leases DHCP", cmd: "/ip route print\n/ip firewall nat print stats\n/ip dhcp-server lease print" },
  { area: "DNS", title: "Prueba de resolución directa", cmd: "dig +short google.com @1.1.1.1 || nslookup google.com 1.1.1.1" },
  { area: "Linux", title: "Servicios fallidos y últimos logs", cmd: "systemctl --failed && journalctl -p err -n 40 --no-pager" },
  { area: "Storage", title: "Espacio, inodos, LVM y RAID", cmd: "df -h && df -i && vgs && cat /proc/mdstat" },
  { area: "Docker", title: "Contenedores y logs recientes", cmd: "docker ps -a && docker stats --no-stream" },
  { area: "Windows", title: "Diagnóstico red y puerto RDP", cmd: "ipconfig /all && Test-NetConnection <IP> -Port 3389" },
  { area: "Apps", title: "Procesos, logs y paquetes de aplicaciones", cmd: "journalctl -u <app> -n 50 --no-pager\nGet-WinEvent -LogName Application -MaxEvents 20" }
];

function buildDiagnosisHtml(diag) {
  return `
    <div class="section-head">
      <h2>Plan sugerido</h2>
      <span class="muted">${diag.client} · ${diag.env.toUpperCase()}</span>
    </div>
    <div class="diagnosis-block">
      <span class="pill">Hipótesis: ${diag.rule.title} (${diag.rule.confidence})</span>
      <h3>Preguntas rápidas para acotar</h3>
      <ul class="step-list">${diag.rule.questions.map((x) => `<li>${x}</li>`).join("")}</ul>
    </div>
    <div class="diagnosis-block">
      <h3>Pasos ordenados</h3>
      <ol class="step-list">${diag.rule.steps.map((x) => `<li>${x}</li>`).join("")}</ol>
      <div class="cmd-header">
        <span class="muted">Comandos de verificación</span>
        <div class="actions-row">
          <button type="button" class="btn btn-secondary btn-sm copy-btn">Copiar</button>
          <button type="button" class="btn btn-primary btn-sm save-quick-btn">Guardar en historial</button>
        </div>
      </div>
      <div class="cmd-box">${diag.rule.commands}</div>
    </div>
  `;
}

// --- Pestaña 1: Problemas habituales ---
const commonGrid = document.getElementById("common-grid");
const commonSearch = document.getElementById("common-search");
const commonOutput = document.getElementById("common-output");
let selectedCommonId = RULES[0].id;

function renderCommonOutput(rule) {
  const diag = {
    env: rule.env,
    client: "Acceso rápido",
    symptom: rule.summary,
    rule,
    status: "open",
    createdAt: new Date().toLocaleString("es-ES")
  };
  commonOutput.innerHTML = buildDiagnosisHtml(diag);
  commonOutput.querySelector(".copy-btn").addEventListener("click", () => copyText(rule.commands));
  commonOutput.querySelector(".save-quick-btn").addEventListener("click", () => {
    cases.unshift({ ...diag, createdAt: new Date().toLocaleString("es-ES") });
    persistCases();
    renderCases();
    showToast("Guardado en historial");
  });
}

function renderCommonGrid(filter = "") {
  const q = filter.trim().toLowerCase();
  const list = RULES.filter(
    (r) => r.title.toLowerCase().includes(q) || r.area.toLowerCase().includes(q) || r.summary.toLowerCase().includes(q)
  );
  commonGrid.innerHTML = "";
  list.forEach((rule) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `common-card ${rule.id === selectedCommonId ? "selected" : ""}`;
    btn.innerHTML = `
      <span class="common-tag">${rule.area}</span>
      <span class="common-title">${rule.title}</span>
      <span class="muted">${rule.summary}</span>
    `;
    btn.addEventListener("click", () => {
      selectedCommonId = rule.id;
      renderCommonGrid(commonSearch.value);
      renderCommonOutput(rule);
    });
    commonGrid.appendChild(btn);
  });
}

commonSearch.addEventListener("input", (e) => renderCommonGrid(e.target.value));
renderCommonGrid();
renderCommonOutput(RULES[0]);

// --- Pestaña 2: Diagnosticar libre + voz ---
const triageForm = document.getElementById("triage-form");
const envSelect = document.getElementById("env-select");
const clientInput = document.getElementById("client-input");
const symptomInput = document.getElementById("symptom-input");
const outputEl = document.getElementById("triage-output");
const saveCaseBtn = document.getElementById("save-case-btn");
const voiceBtn = document.getElementById("voice-btn");

let lastDiagnosis = null;

function analyzeSymptom(text, env) {
  const q = text.toLowerCase();
  const scored = RULES.map((rule) => {
    let score = 0;
    for (const kw of rule.match) {
      if (q.includes(kw)) score += kw.includes(" ") ? 3 : 1;
    }
    if (env === rule.env) score += 1;
    return { rule, score };
  }).sort((a, b) => b.score - a.score);

  const best = scored[0] && scored[0].score > 0 ? scored[0].rule : {
    id: "general",
    env,
    title: "Triage general de sistema",
    confidence: "Base",
    questions: ["¿Cuándo empezó a fallar y qué cambió justo antes?", "¿Afecta a un equipo o a toda la red?"],
    steps: [
      "Reproduce el fallo y anota el mensaje o código exacto.",
      "Aísla si es hardware/cable, red/DNS, permisos o servicio.",
      "Aplica un cambio por vez y verifica con prueba antes/después."
    ],
    commands: "uptime && free -h && df -h\nip -br a && ip r\nsystemctl --failed"
  };

  return {
    env,
    client: clientInput.value.trim() || "Sin asignar",
    symptom: text.trim(),
    rule: best,
    status: "open",
    createdAt: new Date().toLocaleString("es-ES")
  };
}

function renderDiagnosis(diag) {
  lastDiagnosis = diag;
  outputEl.innerHTML = buildDiagnosisHtml(diag);
  outputEl.querySelector(".copy-btn").addEventListener("click", () => copyText(diag.rule.commands));
  outputEl.querySelector(".save-quick-btn").addEventListener("click", () => {
    cases.unshift({ ...diag, createdAt: new Date().toLocaleString("es-ES") });
    persistCases();
    renderCases();
    showToast("Guardado en historial");
  });
}

triageForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = symptomInput.value.trim();
  if (!text) return;
  renderDiagnosis(analyzeSymptom(text, envSelect.value));
});

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
if (SpeechRecognition) {
  const rec = new SpeechRecognition();
  rec.lang = "es-ES";
  rec.interimResults = false;
  voiceBtn.addEventListener("click", () => {
    voiceBtn.classList.add("listening");
    voiceBtn.textContent = "Escuchando...";
    rec.start();
  });
  rec.onresult = (event) => {
    const transcript = event.results[0][0].transcript;
    symptomInput.value = symptomInput.value ? `${symptomInput.value} ${transcript}` : transcript;
  };
  rec.onend = () => {
    voiceBtn.classList.remove("listening");
    voiceBtn.textContent = "Dictar";
  };
  rec.onerror = () => {
    voiceBtn.classList.remove("listening");
    voiceBtn.textContent = "Dictar";
  };
} else {
  voiceBtn.textContent = "Voz no disp.";
  voiceBtn.disabled = true;
}

// --- Pestaña 3: Historial ---
const CASES_KEY = "sysfix_cases_v2";
let cases = JSON.parse(localStorage.getItem(CASES_KEY)) || [];
const casesList = document.getElementById("cases-list");
const casesSearch = document.getElementById("cases-search");
const clearCasesBtn = document.getElementById("clear-cases-btn");
const exportCasesBtn = document.getElementById("export-cases-btn");
const importCasesInput = document.getElementById("import-cases-input");

function persistCases() {
  localStorage.setItem(CASES_KEY, JSON.stringify(cases));
}

function renderCases() {
  const q = (casesSearch.value || "").trim().toLowerCase();
  const filtered = cases.filter(
    (c) =>
      c.client.toLowerCase().includes(q) ||
      c.symptom.toLowerCase().includes(q) ||
      c.rule.title.toLowerCase().includes(q)
  );
  if (!filtered.length) {
    casesList.innerHTML = '<li class="muted">No hay casos que coincidan.</li>';
    return;
  }
  casesList.innerHTML = "";
  filtered.forEach((c) => {
    const realIdx = cases.indexOf(c);
    const isResolved = c.status === "resolved";
    const li = document.createElement("li");
    li.className = "list-item";
    li.innerHTML = `
      <div class="list-top">
        <div>
          <strong>${c.rule.title} · <span class="muted">${c.client}</span></strong>
          <span class="status-pill ${isResolved ? "resolved" : ""}">${isResolved ? "Resuelto" : "Abierto"}</span>
        </div>
        <div class="actions-row">
          <button type="button" class="btn btn-secondary btn-sm toggle-btn">${isResolved ? "Reabrir" : "Resolver"}</button>
          <button type="button" class="btn btn-secondary btn-sm load-btn">Cargar</button>
          <button type="button" class="del-btn" aria-label="Eliminar">×</button>
        </div>
      </div>
      <div class="muted">${c.createdAt} · ${c.env.toUpperCase()}</div>
      <div>${c.symptom}</div>
    `;
    li.querySelector(".toggle-btn").addEventListener("click", () => {
      cases[realIdx].status = isResolved ? "open" : "resolved";
      persistCases();
      renderCases();
    });
    li.querySelector(".load-btn").addEventListener("click", () => {
      envSelect.value = c.env || "linux";
      clientInput.value = c.client === "Sin asignar" ? "" : c.client;
      symptomInput.value = c.symptom;
      renderDiagnosis(c);
      openTab("triage");
      showToast("Caso cargado");
    });
    li.querySelector(".del-btn").addEventListener("click", () => {
      cases.splice(realIdx, 1);
      persistCases();
      renderCases();
    });
    casesList.appendChild(li);
  });
}

casesSearch.addEventListener("input", renderCases);

saveCaseBtn.addEventListener("click", () => {
  const diag = lastDiagnosis || (symptomInput.value.trim() ? analyzeSymptom(symptomInput.value, envSelect.value) : null);
  if (!diag) return;
  cases.unshift({ ...diag, status: diag.status || "open" });
  persistCases();
  renderCases();
  showToast("Caso guardado en historial");
});

clearCasesBtn.addEventListener("click", () => {
  cases = [];
  persistCases();
  renderCases();
});

exportCasesBtn.addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(cases, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "sysfix-cases.json";
  a.click();
  URL.revokeObjectURL(url);
  showToast("JSON exportado");
});

importCasesInput.addEventListener("change", (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      if (!Array.isArray(parsed)) throw new Error("Formato inválido");
      cases = [...parsed, ...cases];
      persistCases();
      renderCases();
      showToast(`Importados ${parsed.length} casos`);
    } catch {
      showToast("Archivo JSON no válido");
    }
  };
  reader.readAsText(file);
  e.target.value = "";
});

renderCases();

// --- Pestaña 4: Playbooks ---
const playbookList = document.getElementById("playbook-list");
const playbookFilter = document.getElementById("playbook-filter");

function renderPlaybooks(filter = "") {
  const q = filter.trim().toLowerCase();
  const rows = PLAYBOOKS.filter(
    (p) => p.area.toLowerCase().includes(q) || p.title.toLowerCase().includes(q) || p.cmd.toLowerCase().includes(q)
  );
  playbookList.innerHTML = "";
  rows.forEach((p) => {
    const li = document.createElement("li");
    li.className = "list-item";
    li.innerHTML = `
      <div class="list-top">
        <strong>${p.title} <span class="muted">· ${p.area}</span></strong>
        <button type="button" class="btn btn-secondary btn-sm">Copiar</button>
      </div>
      <div class="cmd-box">${p.cmd}</div>
    `;
    li.querySelector("button").addEventListener("click", () => copyText(p.cmd));
    playbookList.appendChild(li);
  });
}

playbookFilter.addEventListener("input", (e) => renderPlaybooks(e.target.value));
renderPlaybooks();
