if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

// Pestañas
const tabs = document.querySelectorAll(".tab");
const panels = document.querySelectorAll(".panel");
tabs.forEach((tab) => {
  tab.addEventListener("click", () => {
    const target = tab.dataset.tab;
    tabs.forEach((t) => {
      t.classList.toggle("active", t === tab);
      t.setAttribute("aria-selected", t === tab ? "true" : "false");
    });
    panels.forEach((p) => p.classList.toggle("active", p.id === `tab-${target}`));
  });
});

// Base de conocimiento local de fallos
const RULES = [
  {
    id: "ssh",
    match: ["ssh", "connection refused", "timeout", "puerto 22", "permiso denegado", "auth"],
    title: "Acceso remoto SSH / Puerto 22",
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
    id: "dns",
    match: ["dns", "no resuelve", "nxdomain", "nombre", "internet pero no carga", "resolv"],
    title: "Resolución DNS / Nombre de dominio",
    confidence: "Alta",
    questions: ["¿Hace ping a 1.1.1.1 o 8.8.8.8 pero falla con dominios?"],
    steps: [
      "Distingue fallo de salida (IP pública) vs fallo de resolución (dominio).",
      "Consulta directamente un resolver conocido y revisa /etc/resolv.conf o systemd-resolved.",
      "Limpia caché DNS si hubo cambios recientes de registros."
    ],
    commands: "ping -c 2 1.1.1.1\nnslookup ejemplo.com 1.1.1.1\nresolvectl status"
  },
  {
    id: "dhcp-ip",
    match: ["sin ip", "169.254", "apipa", "dhcp", "no hay internet", "cable", "ethernet", "enlace caído"],
    title: "Capa física / Direccionamiento IP / DHCP",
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
    id: "disk-lvm",
    match: ["disco", "espacio", "lleno", "100%", "lvm", "raid", "mdadm", "inodo", "lectura", "i/o"],
    title: "Almacenamiento, cuotas, LVM o RAID",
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
    match: ["servicio", "caído", "no arranca", "failed", "502", "503", "nginx", "docker", "contenedor", "oom"],
    title: "Servicios, contenedores o memoria (OOM)",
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
    match: ["windows", "rdp", "3389", "smb", "carpeta compartida", "active directory", "bsod", "pantallazo"],
    title: "Windows / SMB / RDP",
    confidence: "Media",
    questions: ["¿Falla por nombre NetBIOS o también por IP?", "¿Bloquea el perfil de red (Público/Privado)?"],
    steps: [
      "Comprueba adaptador, puerta de enlace y caché DNS de Windows.",
      "Verifica servicios TermService / LanmanServer y regla de firewall.",
      "Revisa Visor de eventos (Sistema / Aplicación) en la hora exacta del fallo."
    ],
    commands: "ipconfig /all && ipconfig /flushdns\nTest-NetConnection <IP> -Port 3389\nGet-SmbShare"
  }
];

const PLAYBOOKS = [
  { area: "Red", title: "Estado rápido de interfaces y rutas", cmd: "ip -br a && ip r && ss -tulpn" },
  { area: "DNS", title: "Prueba de resolución directa", cmd: "dig +short google.com @1.1.1.1 || nslookup google.com 1.1.1.1" },
  { area: "Linux", title: "Servicios fallidos y últimos logs", cmd: "systemctl --failed && journalctl -p err -n 40 --no-pager" },
  { area: "Storage", title: "Espacio, inodos, LVM y RAID", cmd: "df -h && df -i && vgs && cat /proc/mdstat" },
  { area: "Docker", title: "Contenedores y logs recientes", cmd: "docker ps -a && docker stats --no-stream" },
  { area: "Windows", title: "Diagnóstico red y puerto RDP", cmd: "ipconfig /all && Test-NetConnection <IP> -Port 3389" }
];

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
    if (env === "network" && (rule.id === "dns" || rule.id === "dhcp-ip" || rule.id === "ssh")) score += 1;
    if (env === "storage" && rule.id === "disk-lvm") score += 2;
    if (env === "containers" && rule.id === "service-boot") score += 2;
    if (env === "windows" && rule.id === "windows-rdp") score += 2;
    return { rule, score };
  }).sort((a, b) => b.score - a.score);

  const best = scored[0] && scored[0].score > 0 ? scored[0].rule : {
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
    createdAt: new Date().toLocaleString("es-ES")
  };
}

function renderDiagnosis(diag) {
  lastDiagnosis = diag;
  outputEl.innerHTML = `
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
      <div class="cmd-box">${diag.rule.commands}</div>
    </div>
  `;
}

triageForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = symptomInput.value.trim();
  if (!text) return;
  renderDiagnosis(analyzeSymptom(text, envSelect.value));
});

// Dictado por voz (Web Speech API cuando está disponible)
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

// Historial en localStorage
const CASES_KEY = "sysfix_cases_v1";
let cases = JSON.parse(localStorage.getItem(CASES_KEY)) || [];
const casesList = document.getElementById("cases-list");
const clearCasesBtn = document.getElementById("clear-cases-btn");

function renderCases() {
  if (!cases.length) {
    casesList.innerHTML = '<li class="muted">Aún no has guardado ningún caso.</li>';
    return;
  }
  casesList.innerHTML = "";
  cases.forEach((c, idx) => {
    const li = document.createElement("li");
    li.className = "list-item";
    li.innerHTML = `
      <div class="list-top">
        <strong>${c.rule.title} · <span class="muted">${c.client}</span></strong>
        <button class="del-btn" aria-label="Eliminar">×</button>
      </div>
      <div class="muted">${c.createdAt} · ${c.env.toUpperCase()}</div>
      <div>${c.symptom}</div>
    `;
    li.querySelector(".del-btn").addEventListener("click", () => {
      cases.splice(idx, 1);
      localStorage.setItem(CASES_KEY, JSON.stringify(cases));
      renderCases();
    });
    casesList.appendChild(li);
  });
}

saveCaseBtn.addEventListener("click", () => {
  const diag = lastDiagnosis || (symptomInput.value.trim() ? analyzeSymptom(symptomInput.value, envSelect.value) : null);
  if (!diag) return;
  cases.unshift(diag);
  localStorage.setItem(CASES_KEY, JSON.stringify(cases));
  renderCases();
  saveCaseBtn.textContent = "Guardado";
  setTimeout(() => (saveCaseBtn.textContent = "Guardar caso"), 1200);
});

clearCasesBtn.addEventListener("click", () => {
  cases = [];
  localStorage.setItem(CASES_KEY, JSON.stringify(cases));
  renderCases();
});

renderCases();

// Playbooks
const playbookList = document.getElementById("playbook-list");
const playbookFilter = document.getElementById("playbook-filter");

function renderPlaybooks(filter = "") {
  const q = filter.trim().toLowerCase();
  const rows = PLAYBOOKS.filter(
    (p) => p.area.toLowerCase().includes(q) || p.title.toLowerCase().includes(q) || p.cmd.toLowerCase().includes(q)
  );
  playbookList.innerHTML = rows
    .map(
      (p) => `
      <li class="list-item">
        <div class="list-top"><strong>${p.title}</strong><span class="muted">${p.area}</span></div>
        <div class="cmd-box">${p.cmd}</div>
      </li>
    `
    )
    .join("");
}

playbookFilter.addEventListener("input", (e) => renderPlaybooks(e.target.value));
renderPlaybooks();
