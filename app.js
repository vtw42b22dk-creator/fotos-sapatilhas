const KEYS = {
  gemini: "fotos_sapatilhas_gemini",
  photoroom: "fotos_sapatilhas_photoroom",
  sandbox: "fotos_sapatilhas_sandbox_v2",
  modo: "fotos_sapatilhas_modo_defeitos",
  gastos: "fotos_sapatilhas_gastos_v1",
  tamanho: "fotos_sapatilhas_tamanho",
  pc: "fotos_sapatilhas_pc",
  sala: "fotos_sapatilhas_sala",
  api: "fotos_sapatilhas_api",
  git: "fotos_sapatilhas_git",
};

const MODELOS_GEMINI = [
  "gemini-2.5-flash",
  "gemini-3.8-flash",
  "gemini-2.5-flash-lite",
  "gemini-3.5-flash",
];
const MODELOS_GEMINI_IMAGEM = [
  "gemini-3.1-flash-image",
  "gemini-2.5-flash-image",
];
const LIMITE_CONFIANCA = 0.55;
const DB_NOME = "fotos-sapatilhas";
const DB_VER = 2;

const PROMPT_GEMINI = `És um avaliador de sapatilhas usadas para anúncios na Vinted.
Analisa APENAS o que está visível na fotografia original. Não inventes marca, modelo, cores nem tamanho.
O tamanho NÃO vem da foto: o utilizador indica-o depois. Não escrevas título nem descrição.

Devolve JSON com:
- marca (ex: "New Balance", "Asics")
- modelo_provavel (ex: "FuelCell Rebel v5", "Novablast")
- tipo_en: quase sempre "Running Shoes"
- cor_en: cores visíveis em inglês, sem barras. Upper primeiro; inclui a sola se contrastar. Ex: "Beige Brown" ou "Grey Orange"
- cor_pt: cores do upper em português, minúsculas, com "e" se forem duas. Ex: "bege e castanho" ou "cinzento"
- sola_pt: cor da sola em português SE for claramente diferente do upper (ex: "creme", "laranja"). Senão string vazia.
- leveza: "muito" ou "super"
- estado_geral: resumo curto em português
- defeitos: lista de {zona, tipo, gravidade, descricao}; gravidade só: baixa, media, alta
- confianca: número de 0 a 1
- precisa_revisao_humana: true se o modelo for duvidoso ou a foto for má
- motivo_revisao: texto curto, ou string vazia
Usa acentos portugueses normais (ç, ã, ão, é).`;

const PROMPT_CENA = `Image 1 is the pair of sneakers to list. Keep their exact real identity: colors, materials, logos, mesh, sole, shape and any visible wear. Do not turn them into a different model or brand.

Image 2 is the EMPTY photography set that MUST appear in the result: light oak table, beige textured wall, small plant in a black pot on the left. Use this set exactly. Do not invent another room, studio, floor or wall.

Image 3 is ONLY a camera, layout, VOLUME and SMOOTHNESS reference (grey/orange ASICS). Copy:
- camera height and three-quarter side view from the left
- both shoes sitting on the table pointing left, same size in the frame, same contact shadow on the wood
- the silver coiled metal spring shoe tree inserted in each shoe opening
- uppers TAUT, plump, round and SMOOTH like image 3 — not empty, not wavy, not rumpled, not crushed
- laces tucked INSIDE the sneakers (stuffed into the opening), not hanging, not in a bow on the vamp
Do NOT copy those ASICS, their color, or their logos. DO copy the stuffed volume, smooth uppers, metal shoe trees and tucked-laces presentation.

Task: photograph the sneakers from image 1 sitting on the table of image 2, with the same composition and presentation as image 3. Restage them. Do not paste the original camera angle (hand-held, top-down, on a bed, etc.).
Insert a silver metal spring shoe tree in each sneaker so they stand plump, not collapsed.
Tuck every lace inside the shoes.
Remove hands, arms, people, hangers, beds, walls from image 1, text and watermarks.
If both shoes are visible in image 1, show both sitting like image 3. If only one is clearly visible, show that one in the front-shoe position of image 3, still with the shoe tree and laces tucked in.

CRITICAL in EVERY mode: image 1 is often an empty, collapsed, wavy or rumpled phone photo. That crumpled look is NOT wear. You MUST restage the pair stuffed, with smooth taut uppers like image 3. Flatten waves, rumples, crushed toeboxes and wrinkled mesh/knit. Do not leave the shoes looking like an unstuffed sock.
Do not reshape the pair into a different model. Do not change colors, materials or logos. Do not invent damage. Do not make radical identity edits.
Photorealistic product photo. Portrait 3:4. No text overlay.`;

const PRECOS_USD = {
  "gemini-3.1-flash-image": { input: 0.5, outputText: 3, outputImage: 60 },
  "gemini-2.5-flash-image": { input: 0.3, outputText: 2.5, outputImage: 30 },
  "gemini-2.5-flash": { input: 0.15, outputText: 0.6, outputImage: 0 },
  "gemini-2.5-flash-lite": { input: 0.075, outputText: 0.3, outputImage: 0 },
  "gemini-3.8-flash": { input: 0.75, outputText: 3.75, outputImage: 0 },
  "gemini-3.5-flash": { input: 0.3, outputText: 2.5, outputImage: 0 },
};
const USD_EUR = 0.92;

function lerModoDefeitos() {
  return localStorage.getItem(KEYS.modo) === "corrigir" ? "corrigir" : "copiar";
}

function gravarModoDefeitos(modo) {
  localStorage.setItem(KEYS.modo, modo === "corrigir" ? "corrigir" : "copiar");
}

function lerTamanho() {
  const el = document.getElementById("tamanho-anuncio");
  const doCampo = String(el?.value || "").trim();
  return doCampo || localStorage.getItem(KEYS.tamanho) || "";
}

function gravarTamanho(valor) {
  const limpo = String(valor || "").trim();
  localStorage.setItem(KEYS.tamanho, limpo);
  const el = document.getElementById("tamanho-anuncio");
  if (el && limpo) el.value = limpo;
}

function limparCorEn(texto) {
  return String(texto || "")
    .replace(/\s*\/\s*/g, " ")
    .replace(/[,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function montarTextos(analise, tamanho) {
  const marca = String(analise?.marca || "").trim();
  const modelo = String(analise?.modelo_provavel || "").trim();
  const tipo = String(analise?.tipo_en || "Running Shoes").trim() || "Running Shoes";
  const corEn = limparCorEn(analise?.cor_en || analise?.cor || "");
  const corPt = String(analise?.cor_pt || "").trim();
  const sola = String(analise?.sola_pt || "").trim();
  const leveza = String(analise?.leveza || "").toLowerCase() === "super" ? "super" : "muito";
  const tam = String(tamanho || "").trim();
  const titulo = [marca, modelo, tipo, corEn].filter(Boolean).join(" ");
  let descricao = `Sapatilhas ${marca} ${modelo} em ${corPt || corEn.toLowerCase()}`;
  if (sola) descricao += ` com sola ${sola}`;
  descricao += `. Modelo ${leveza} leve, confortável e em excelente estado de conservação.`;
  if (tam) descricao += ` Tamanho ${tam}.`;
  return {
    titulo_en: titulo,
    descricao_pt: descricao,
    tamanho: tam || analise?.tamanho || "",
    cor: corEn,
  };
}

function promptCena({ corrigirDefeitos, pedido, temFotoAtual } = {}) {
  let extra = corrigirDefeitos
    ? "\n\nDefect policy: Also RETOUCH real wear (scuffs, stains, dirt, scratches, marks). Keep the exact model, colors, logos and shape. Do not invent a different pair."
    : "\n\nDefect policy: COPY REAL WEAR EXACTLY (stains, scuffs, scratches, dirt, holes, paint). Do NOT keep empty-shoe wrinkles, waves or rumpled fabric — those must be smoothed with shoe trees as described above. Do not remove actual defects.";
  if (temFotoAtual) {
    extra += "\n\nImage 4 is the current listing photo. Apply the user correction to it. Keep the same table, plant, wall, camera, shoe trees and tucked laces unless the user asks otherwise.";
  }
  if (pedido) extra += `\n\nUser correction request (mandatory): ${pedido}`;
  return PROMPT_CENA + extra;
}

function diaLocal() {
  return new Date().toISOString().slice(0, 10);
}

function gastosVazios() {
  return { usd: 0, chamadas: 0, fotos: 0, hoje: { dia: diaLocal(), usd: 0, fotos: 0, chamadas: 0 } };
}

function lerGastos() {
  try {
    const data = JSON.parse(localStorage.getItem(KEYS.gastos) || "null") || gastosVazios();
    if (data.hoje?.dia !== diaLocal()) data.hoje = { dia: diaLocal(), usd: 0, fotos: 0, chamadas: 0 };
    return data;
  } catch (e) {
    return gastosVazios();
  }
}

function gravarGastos(data) {
  localStorage.setItem(KEYS.gastos, JSON.stringify(data));
}

function tokensUso(usage) {
  const u = usage || {};
  const detalhesOut = u.candidatesTokensDetails || u.candidates_tokens_details || [];
  let imageOut = 0;
  let textOut = 0;
  detalhesOut.forEach((d) => {
    const n = Number(d.tokenCount || d.token_count || 0);
    if (String(d.modality || "").toUpperCase() === "IMAGE") imageOut += n;
    else textOut += n;
  });
  if (!imageOut && !textOut) textOut = Number(u.candidatesTokenCount || u.candidates_token_count || 0);
  return {
    input: Number(u.promptTokenCount || u.prompt_token_count || 0),
    textOut,
    imageOut,
  };
}

function usdDeUso(modelo, usage) {
  const p = PRECOS_USD[modelo] || PRECOS_USD["gemini-2.5-flash"];
  const t = tokensUso(usage);
  let usd = (t.input * p.input + t.textOut * p.outputText + t.imageOut * p.outputImage) / 1e6;
  if (usd < 0.0001 && /image/i.test(modelo || "")) usd = 0.067;
  return usd;
}

function euro(usd) {
  return `${(Number(usd || 0) * USD_EUR).toFixed(2).replace(".", ",")} €`;
}

function acrescentarGasto({ modelo, usage, foto }) {
  const usd = usdDeUso(modelo, usage);
  const data = lerGastos();
  data.usd += usd;
  data.chamadas += 1;
  if (foto) data.fotos += 1;
  data.hoje.usd += usd;
  data.hoje.chamadas += 1;
  if (foto) data.hoje.fotos += 1;
  gravarGastos(data);
  return usd;
}

const ESQUEMA_GEMINI = {
  type: "OBJECT",
  properties: {
    marca: { type: "STRING" },
    modelo_provavel: { type: "STRING" },
    tipo_en: { type: "STRING" },
    cor_en: { type: "STRING" },
    cor_pt: { type: "STRING" },
    sola_pt: { type: "STRING" },
    leveza: { type: "STRING", enum: ["muito", "super"] },
    estado_geral: { type: "STRING" },
    defeitos: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          zona: { type: "STRING" },
          tipo: { type: "STRING" },
          gravidade: { type: "STRING", enum: ["baixa", "media", "alta"] },
          descricao: { type: "STRING" },
        },
        required: ["zona", "tipo", "gravidade", "descricao"],
      },
    },
    confianca: { type: "NUMBER" },
    precisa_revisao_humana: { type: "BOOLEAN" },
    motivo_revisao: { type: "STRING" },
  },
  required: [
    "marca",
    "modelo_provavel",
    "tipo_en",
    "cor_en",
    "cor_pt",
    "sola_pt",
    "leveza",
    "estado_geral",
    "defeitos",
    "confianca",
    "precisa_revisao_humana",
    "motivo_revisao",
  ],
};

const drop = document.getElementById("drop");
const processar = document.getElementById("processar");
const estadoTexto = document.getElementById("estado-texto");
const barra = document.getElementById("barra");
const barraFill = document.getElementById("barra-fill");
const log = document.getElementById("log");
const selos = document.getElementById("selos");
const numeros = document.getElementById("numeros");
const lista = document.getElementById("lista");
const abas = document.getElementById("abas");
const olho = document.getElementById("olho");
const dialogoChaves = document.getElementById("dialogo-chaves");
const formChaves = document.getElementById("form-chaves");
const dialogoCorrigir = document.getElementById("dialogo-corrigir");
const formCorrigir = document.getElementById("form-corrigir");
const dialogoFotos = document.getElementById("dialogo-fotos");
const dialogoMais = document.getElementById("dialogo-mais");
const dialogoEscolher = document.getElementById("dialogo-escolher");

let aba = "prontas";
let ultimo = null;
let aEnviar = false;
let aMandarVinted = false;
let aCorrerLocal = false;
let modo = "telemovel";
let apiBase = "";
let botVinted = false;
let corrigirId = "";
let rascunhoFotos = [];
let aAdicionarExtra = false;
let aAtualizar = false;
let aSincronizar = false;
let aEnviarPc = false;
let urlLigar = "";
let salaLigada = false;
let gitLigado = false;
let aSincronizarGit = false;
let apagadosSala = new Set();
let aRepetirPrincipal = false;
let pickModo = "novo";
let principalIndex = 0;
const urlsEscolha = [];
const urlsBlob = new Map();

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

const PAGINA_TELEMOVEL = "https://vtw42b22dk-creator.github.io/fotos-sapatilhas/";
const GIT_REPO = "vtw42b22dk-creator/fotos-sapatilhas";
const GIT_RAW = "https://raw.githubusercontent.com/vtw42b22dk-creator/fotos-sapatilhas/master/";

function chavePredefinida() {
  return String(window.FOTOS_CHAVE_GEMINI || "").trim();
}

function gravarPcUrl(url) {
  const bruto = String(url || "").trim();
  if (!bruto) return;
  const limpo = (bruto.includes("://") ? bruto : `http://${bruto}`).replace(/\/$/, "");
  localStorage.setItem(KEYS.pc, limpo);
}

function lerPcUrl() {
  return String(localStorage.getItem(KEYS.pc) || "").trim().replace(/\/$/, "");
}

function gravarApiUrl(url) {
  const limpo = String(url || "").trim().replace(/\/$/, "");
  if (/^https:\/\//i.test(limpo)) localStorage.setItem(KEYS.api, limpo);
}

function lerApiUrl() {
  return String(localStorage.getItem(KEYS.api) || "").trim().replace(/\/$/, "");
}

function gravarGitToken(token) {
  const t = String(token || "").trim();
  if (t) localStorage.setItem(KEYS.git, t);
}

function lerGitToken() {
  return String(localStorage.getItem(KEYS.git) || "").trim();
}

function apiUrl(path) {
  const p = String(path || "").replace(/^\//, "");
  return apiBase ? `${apiBase}/${p}` : p;
}

function lerSala() {
  try {
    const v = String(localStorage.getItem(KEYS.sala) || "").trim();
    if (!v) return null;
    if (v.startsWith("{")) return JSON.parse(v);
    return { id: v, base: "https://jsonblob.com/api/jsonBlob" };
  } catch (e) {
    return null;
  }
}

function gravarSala(sala) {
  if (!sala?.id) return;
  localStorage.setItem(KEYS.sala, JSON.stringify({ id: String(sala.id), base: String(sala.base || "https://jsonblob.com/api/jsonBlob") }));
}

async function fetchTempo(url, opts = {}, ms = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

function importarChaveDaLigacao() {
  try {
    const hash = new URLSearchParams(String(location.hash || "").replace(/^#/, ""));
    const busca = new URLSearchParams(location.search);
    const pc = String(hash.get("pc") || busca.get("pc") || "").trim();
    if (pc) gravarPcUrl(pc);
    const api = String(hash.get("api") || busca.get("api") || "").trim();
    if (api) gravarApiUrl(decodeURIComponent(api));
    const sala = String(hash.get("sala") || busca.get("sala") || "").trim();
    const salaBase = String(hash.get("salabase") || busca.get("salabase") || "").trim();
    if (sala) gravarSala({ id: sala, base: salaBase ? decodeURIComponent(salaBase) : "https://jsonblob.com/api/jsonBlob" });
    const git = String(hash.get("git") || busca.get("git") || "").trim();
    if (git) gravarGitToken(decodeURIComponent(git));
    const g = String(hash.get("g") || busca.get("g") || "").trim();
    if (g) localStorage.setItem(KEYS.gemini, g);
    if (g || pc || sala || api || git) {
      history.replaceState({}, "", `${location.pathname}${location.search}`.replace(/[?&]g=[^&]*/g, "").replace(/\?$/, "") || "./");
    }
    return Boolean(g);
  } catch (e) {
    return false;
  }
}

function lerChaves() {
  const sandboxGuardado = localStorage.getItem(KEYS.sandbox);
  return {
    gemini: (localStorage.getItem(KEYS.gemini) || chavePredefinida() || "").trim(),
    photoroom: localStorage.getItem(KEYS.photoroom) || "",
    sandbox: sandboxGuardado === null ? false : sandboxGuardado !== "0",
  };
}

function gravarChaves({ gemini, photoroom, sandbox }) {
  const chave = String(gemini || "").trim();
  localStorage.setItem(KEYS.gemini, chave);
  localStorage.setItem(KEYS.photoroom, String(photoroom || "").trim());
  localStorage.setItem(KEYS.sandbox, sandbox ? "1" : "0");
  gravarChaveIdb(chave);
}

async function chaveDeIdb() {
  try {
    const row = await idbGet("meta", "gemini");
    return String(row?.valor || "").trim();
  } catch (e) {
    return "";
  }
}

async function gravarChaveIdb(valor) {
  try {
    await idbPut("meta", { id: "gemini", valor: String(valor || "").trim() });
  } catch (e) {}
}

async function garantirChaveGuardada() {
  let gemini = (localStorage.getItem(KEYS.gemini) || "").trim();
  if (!gemini) gemini = await chaveDeIdb();
  if (!gemini) gemini = chavePredefinida();
  if (gemini) {
    localStorage.setItem(KEYS.gemini, gemini);
    await gravarChaveIdb(gemini);
  }
  return gemini;
}

function urlFicheiro(rel) {
  if (!rel) return "";
  if (/^https?:\/\//i.test(rel)) return rel;
  const limpo = String(rel).replace(/^\.\//, "");
  if (limpo.startsWith("anuncios/")) return `${GIT_RAW}${limpo}`;
  return apiUrl(`api/ficheiro?p=${encodeURIComponent(rel)}`);
}

function blobUrl(chave, blob) {
  if (!blob) return "";
  const velho = urlsBlob.get(chave);
  if (velho) URL.revokeObjectURL(velho);
  const url = URL.createObjectURL(blob);
  urlsBlob.set(chave, url);
  return url;
}

function comTimeout(promessa, ms, mensagem) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(mensagem)), ms);
    promessa.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

function abrirDB() {
  return comTimeout(new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NOME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("fila")) db.createObjectStore("fila", { keyPath: "id" });
      if (!db.objectStoreNames.contains("fichas")) db.createObjectStore("fichas", { keyPath: "id" });
      if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("O browser recusou a memória local."));
    req.onblocked = () => reject(new Error("Fecha as outras abas deste site e tenta outra vez."));
  }), 3500, "A memória do browser não respondeu. Fecha as outras abas deste site.");
}

async function idbTodos(store) {
  const db = await abrirDB();
  return comTimeout(new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
    tx.onabort = () => reject(tx.error || new Error("Não li a memória local."));
  }), 4000, "Não consegui ler os anúncios gravados.");
}

async function idbGet(store, id) {
  const db = await abrirDB();
  return comTimeout(new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readonly");
    const req = tx.objectStore(store).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
    tx.onabort = () => reject(tx.error || new Error("Não li a memória local."));
  }), 8000, "Não encontrei esse anúncio na memória.");
}

async function idbPut(store, value) {
  const db = await abrirDB();
  return comTimeout(new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    const req = tx.objectStore(store).put(value);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || tx.error);
    tx.onabort = () => reject(tx.error || new Error("Não gravei no browser."));
  }), 6000, "Não consegui gravar no browser. O anúncio mesmo assim aparece em baixo.");
}

async function idbDelete(store, id) {
  const db = await abrirDB();
  return comTimeout(new Promise((resolve, reject) => {
    const tx = db.transaction(store, "readwrite");
    const req = tx.objectStore(store).delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || tx.error);
    tx.onabort = () => reject(tx.error || new Error("Não apaguei da memória."));
  }), 8000, "Não consegui apagar da memória local.");
}

async function asBlob(data) {
  if (!data) return null;
  if (data instanceof Blob) return data.slice(0, data.size, data.type || "image/jpeg");
  return new Blob([data], { type: "image/jpeg" });
}

async function hashBlob(blob) {
  const buf = await blob.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function parseJsonSolto(texto) {
  const bruto = String(texto || "").trim();
  const tentativas = [bruto];
  const fence = bruto.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) tentativas.push(fence[1].trim());
  const bloco = bruto.match(/\{[\s\S]*\}/);
  if (bloco) tentativas.push(bloco[0]);
  for (const t of tentativas) {
    try {
      const data = JSON.parse(t);
      if (data && typeof data === "object") return data;
    } catch (e) {}
  }
  throw new Error("A resposta da IA não veio em JSON válido.");
}

function corrigirUtf8(texto) {
  const t = String(texto ?? "");
  if (!t.includes("Ã")) return t;
  try {
    const bytes = Uint8Array.from(t, (ch) => ch.charCodeAt(0) & 0xff);
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (decoded && decoded.length < t.length) return decoded;
  } catch (e) {}
  return t;
}

function gravidade(valor) {
  const v = String(valor || "").toLowerCase().replace("média", "media").replace("médio", "media");
  if (["baixa", "media", "alta"].includes(v)) return v;
  if (["low", "minor"].includes(v)) return "baixa";
  if (["medium", "moderate"].includes(v)) return "media";
  if (["high", "severe", "grave"].includes(v)) return "alta";
  return "media";
}

function normalizarAnalise(data) {
  const defeitos = (data.defeitos || []).filter((d) => d && typeof d === "object").map((d) => ({
    zona: String(d.zona || "não especificada").trim(),
    tipo: String(d.tipo || "defeito").trim(),
    gravidade: gravidade(d.gravidade),
    descricao: String(d.descricao || "").trim(),
  }));
  let confianca = Number(data.confianca);
  if (!Number.isFinite(confianca)) confianca = 0;
  confianca = Math.max(0, Math.min(1, confianca));
  let precisa = Boolean(data.precisa_revisao_humana);
  if (defeitos.some((d) => d.gravidade === "alta")) precisa = true;
  if (confianca < LIMITE_CONFIANCA) precisa = true;
  const base = {
    marca: corrigirUtf8(String(data.marca || "").trim()),
    modelo_provavel: corrigirUtf8(String(data.modelo_provavel || "").trim()),
    tipo_en: corrigirUtf8(String(data.tipo_en || "Running Shoes").trim()) || "Running Shoes",
    cor_en: limparCorEn(corrigirUtf8(String(data.cor_en || data.cor || "").trim())),
    cor_pt: corrigirUtf8(String(data.cor_pt || "").trim()),
    sola_pt: corrigirUtf8(String(data.sola_pt || "").trim()),
    leveza: String(data.leveza || "muito").toLowerCase() === "super" ? "super" : "muito",
    cor: limparCorEn(corrigirUtf8(String(data.cor_en || data.cor || "").trim())),
    tamanho: "",
    estado_geral: corrigirUtf8(String(data.estado_geral || "").trim()),
    defeitos,
    confianca: Math.round(confianca * 1000) / 1000,
    precisa_revisao_humana: precisa,
    motivo_revisao: corrigirUtf8(String(data.motivo_revisao || "").trim()),
    titulo_en: "",
    descricao_pt: "",
  };
  return { ...base, ...montarTextos(base, "") };
}

async function paraJpeg(blob, ladoMax, qualidade) {
  const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
  const scale = Math.min(1, ladoMax / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  return new Promise((resolve, reject) => {
    c.toBlob((out) => (out ? resolve(out) : reject(new Error("Não converti a foto."))), "image/jpeg", qualidade);
  });
}

async function pngParaJpeg(blob) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(bmp, 0, 0);
  bmp.close?.();
  return new Promise((resolve, reject) => {
    c.toBlob((out) => (out ? resolve(out) : reject(new Error("Não gravei o JPEG."))), "image/jpeg", 0.92);
  });
}

async function blobParaB64(blob) {
  const dataUrl = await new Promise((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result || ""));
    leitor.onerror = () => reject(new Error("Não li a foto."));
    leitor.readAsDataURL(blob);
  });
  return dataUrl.split(",")[1] || "";
}

function b64ParaBlob(b64) {
  const raw = String(b64 || "").replace(/^data:image\/\w+;base64,/, "");
  if (!raw) return null;
  try {
    const bin = atob(raw);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: "image/jpeg" });
  } catch (e) {
    return null;
  }
}

async function jpegB64(blob, lado) {
  if (!blob) return "";
  try {
    return await blobParaB64(await paraJpeg(blob, lado, 0.8));
  } catch (e) {
    try { return await blobParaB64(blob); } catch (err) { return ""; }
  }
}

async function fichaParaEnvio(ficha) {
  return {
    id: ficha.id,
    ficheiro_original: ficha.ficheiro_original,
    analise: ficha.analise || {},
    precisa_revisao: Boolean(ficha.precisa_revisao),
    motivos_revisao: ficha.motivos_revisao || [],
    fonte_foto: ficha.fonte_foto,
    custo_usd: ficha.custo_usd || 0,
    erros: ficha.erros || [],
    foto: await jpegB64(ficha.fotoBlob, 1200),
    original: await jpegB64(ficha.originalBlob, 1200),
    extras: await Promise.all((ficha.extrasBlobs || []).map((b) => jpegB64(b, 1000))),
  };
}

const SALA_BASES = [
  "https://jsonblob.com/api/jsonBlob",
  "https://api.jsonblob.com",
];

function salaUrl(sala) {
  return `${String(sala.base).replace(/\/$/, "")}/${encodeURIComponent(sala.id)}`;
}

function idDaRespostaSala(r, base) {
  const header = r.headers.get("X-JsonBlob-Id") || "";
  if (header) return { id: header, base };
  const loc = r.headers.get("Location") || "";
  const id = loc.split("/").filter(Boolean).pop() || "";
  if (!id) return null;
  const baseUsada = loc.startsWith("http") ? loc.replace(/\/[^/]+$/, "") : base;
  return { id, base: baseUsada };
}

async function criarSala() {
  const corpo = JSON.stringify({ v: 1, anuncios: [], apagados: [] });
  for (const base of SALA_BASES) {
    try {
      const url = /api\.jsonblob\.com$/i.test(base.replace(/\/$/, "")) ? "https://api.jsonblob.com/" : base.replace(/\/$/, "");
      const r = await fetchTempo(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: corpo,
      }, 8000);
      if (!r.ok) continue;
      const sala = idDaRespostaSala(r, base);
      if (sala?.id) {
        gravarSala(sala);
        salaLigada = true;
        return sala;
      }
    } catch (e) {}
  }
  return null;
}

async function fichaParaSala(ficha) {
  return {
    id: ficha.id,
    processado_em: ficha.processado_em,
    precisa_revisao: Boolean(ficha.precisa_revisao),
    motivos_revisao: ficha.motivos_revisao || [],
    analise: ficha.analise || {},
    ficheiro_original: ficha.ficheiro_original,
    fonte_foto: ficha.fonte_foto,
    custo_usd: ficha.custo_usd || 0,
    foto: await jpegB64(ficha.fotoBlob, 900),
    extras: await Promise.all((ficha.extrasBlobs || []).slice(0, 6).map((b) => jpegB64(b, 720))),
  };
}

async function sincronizarSala() {
  const sala = lerSala();
  if (!sala?.id || aSincronizar) return;
  aSincronizar = true;
  try {
    const r = await fetchTempo(salaUrl(sala), { headers: { Accept: "application/json" }, cache: "no-store" }, 10000);
    if (r.status === 404) {
      localStorage.removeItem(KEYS.sala);
      salaLigada = false;
      return;
    }
    if (!r.ok) {
      salaLigada = false;
      return;
    }
    const remoto = await r.json().catch(() => ({}));
    salaLigada = true;
    const remotos = Array.isArray(remoto.anuncios) ? remoto.anuncios : [];
    const apagados = new Set([...(remoto.apagados || []), ...apagadosSala].map(String));
    apagadosSala = apagados;
    let locais = [];
    try { locais = await idbTodos("fichas"); } catch (e) { locais = []; }
    const porId = new Map();
    for (const f of locais) {
      if (f?.id && !apagados.has(String(f.id))) porId.set(String(f.id), f);
    }
    let mudouLocal = false;
    for (const p of remotos) {
      const ident = String(p.id || "");
      if (!ident || apagados.has(ident)) continue;
      const ja = porId.get(ident);
      if (ja && String(ja.processado_em || "") >= String(p.processado_em || "")) continue;
      const ficha = fichaDePacote({ ...p, foto_b64: p.foto, extras_b64: p.extras });
      if (!ficha.fotoBlob) continue;
      try { await idbPut("fichas", ficha); } catch (e) {}
      porId.set(ident, ficha);
      mudouLocal = true;
    }
    for (const idAp of apagados) {
      if (porId.has(idAp)) {
        try { await idbDelete("fichas", idAp); } catch (e) {}
        porId.delete(idAp);
        mudouLocal = true;
      }
    }
    if (mudouLocal && !aCorrerLocal && !aMandarVinted && !aEnviar) {
      try { pintar(await estadoTelemovel()); } catch (e) {}
    }
    const precisaPush = [...porId.values()].some((f) => {
      const rmt = remotos.find((x) => String(x.id) === String(f.id));
      return !rmt || String(f.processado_em || "") > String(rmt.processado_em || "");
    }) || [...apagados].some((x) => !(remoto.apagados || []).map(String).includes(x));
    if (!precisaPush) return;
    const ordenados = [...porId.values()].sort((a, b) => String(b.processado_em).localeCompare(String(a.processado_em))).slice(0, 8);
    const anuncios = [];
    for (const f of ordenados) {
      try { anuncios.push(await fichaParaSala(f)); } catch (e) {}
    }
    await fetchTempo(salaUrl(sala), {
      method: "PUT",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ v: 1, anuncios, apagados: [...apagados].slice(-80) }),
    }, 15000);
  } catch (e) {
    salaLigada = false;
  } finally {
    aSincronizar = false;
  }
}

function textoParaGitB64(texto) {
  return btoa(unescape(encodeURIComponent(String(texto || ""))));
}

async function blobParaGitB64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

async function gitApi(path, opts = {}) {
  const token = lerGitToken();
  const headers = { Accept: "application/vnd.github+json", ...(opts.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetchTempo(`https://api.github.com/repos/${GIT_REPO}/contents/${path}`, { ...opts, headers }, opts.ms || 25000);
}

async function gitPut(path, contentB64, mensagem) {
  if (!lerGitToken()) return false;
  let sha;
  try {
    const atual = await gitApi(`${path}?ref=master`);
    if (atual.ok) sha = (await atual.json()).sha;
  } catch (e) {}
  const corpo = { message: mensagem, content: contentB64, branch: "master" };
  if (sha) corpo.sha = sha;
  const r = await gitApi(path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  return r.ok;
}

async function fetchGitFicheiro(rel) {
  const nome = String(rel || "").replace(/^\//, "");
  for (const base of [GIT_RAW, PAGINA_TELEMOVEL]) {
    try {
      const r = await fetchTempo(`${base}${nome}?t=${Date.now()}`, { cache: "no-store" }, 12000);
      if (r.ok) return r;
    } catch (e) {}
  }
  return null;
}

function podeFalarComPc() {
  if (apiBase) return true;
  if (/github\.io$/i.test(location.hostname)) return false;
  return modo === "servidor";
}

async function descobrirPc() {
  try {
    const ir = await fetchGitFicheiro("anuncios/pc.json");
    if (!ir) return "";
    const j = await ir.json().catch(() => ({}));
    const api = String(j.api || "").trim().replace(/\/$/, "");
    if (!/^https:\/\//i.test(api)) return "";
    const res = await fetchTempo(`${api}/api/estado`, { cache: "no-store" }, 8000);
    if (!res.ok || !(await res.json())?.ok) return "";
    gravarApiUrl(api);
    apiBase = api;
    return api;
  } catch (e) {
    return "";
  }
}

async function enviarAnuncioAoGit(ficha) {
  if (!lerGitToken() || !ficha?.fotoBlob) return "";
  const ident = String(ficha.id || "").replace(/[^a-zA-Z0-9._-]/g, "");
  if (!ident) return "";
  try {
    const foto = await paraJpeg(ficha.fotoBlob, 1200, 0.8);
    const okFoto = await gitPut(`anuncios/${ident}/foto.jpg`, await blobParaGitB64(foto), `Foto ${ident}`);
    if (!okFoto) return "";
    if (ficha.originalBlob) {
      await gitPut(`anuncios/${ident}/original.jpg`, await blobParaGitB64(await paraJpeg(ficha.originalBlob, 900, 0.72)), `Original ${ident}`);
    }
    const extras = [];
    const listaExtras = (ficha.extrasBlobs || []).slice(0, 6);
    for (let i = 0; i < listaExtras.length; i += 1) {
      const nome = `extra-${i + 1}.jpg`;
      await gitPut(`anuncios/${ident}/${nome}`, await blobParaGitB64(await paraJpeg(listaExtras[i], 900, 0.72)), `Extra ${ident}`);
      extras.push(`anuncios/${ident}/${nome}`);
    }
    const fichaGit = {
      id: ident,
      hash: ident,
      ficheiro_original: ficha.ficheiro_original || "telemovel.jpg",
      foto_final: `anuncios/${ident}/foto.jpg`,
      original_guardada: ficha.originalBlob ? `anuncios/${ident}/original.jpg` : "",
      extras_guardadas: extras,
      analise: ficha.analise || {},
      precisa_revisao: Boolean(ficha.precisa_revisao),
      motivos_revisao: ficha.motivos_revisao || [],
      pasta: ficha.pasta || "saida",
      fonte_foto: ficha.fonte_foto || "gemini",
      custo_usd: ficha.custo_usd || 0,
      erros: ficha.erros || [],
      processado_em: ficha.processado_em || agoraIso(),
      origem: ficha.origem || "telemovel",
    };
    await gitPut(`anuncios/${ident}/ficha.json`, textoParaGitB64(JSON.stringify(fichaGit)), `Ficha ${ident}`);
    let indice = { v: 1, anuncios: [] };
    try {
      const ir = await fetchGitFicheiro("anuncios/indice.json");
      if (ir) indice = await ir.json();
    } catch (e) {}
    const lista = (indice.anuncios || []).filter((x) => String(x.id) !== ident);
    lista.unshift({
      id: ident,
      processado_em: fichaGit.processado_em,
      precisa_revisao: fichaGit.precisa_revisao,
      titulo_en: (fichaGit.analise || {}).titulo_en || ident,
    });
    indice.anuncios = lista.slice(0, 40);
    indice.atualizado_em = agoraIso();
    const ok = await gitPut("anuncios/indice.json", textoParaGitB64(JSON.stringify(indice, null, 2)), `Indice ${ident}`);
    if (ok) {
      gitLigado = true;
      return "git";
    }
  } catch (e) {
    acrescentarMsgLocal(`Não gravei no GitHub: ${e.message || e}`);
  }
  return "";
}

async function puxarAnunciosGit() {
  if (aSincronizarGit) return;
  aSincronizarGit = true;
  try {
    const ir = await fetchGitFicheiro("anuncios/indice.json");
    if (!ir) return;
    const indice = await ir.json().catch(() => ({}));
    const itens = Array.isArray(indice.anuncios) ? indice.anuncios : [];
    if (ir.ok) gitLigado = true;
    let mudou = false;
    for (const resumo of itens.slice(0, 30)) {
      const id = String(resumo.id || "").replace(/[^a-zA-Z0-9._-]/g, "");
      if (!id) continue;
      let ja = null;
      try { ja = await idbGet("fichas", id); } catch (e) {}
      if (ja && String(ja.processado_em || "") >= String(resumo.processado_em || "")) continue;
      const fr = await fetchGitFicheiro(`anuncios/${id}/ficha.json`);
      if (!fr) continue;
      const p = await fr.json().catch(() => null);
      if (!p) continue;
      const fotoR = await fetchGitFicheiro(p.foto_final || `anuncios/${id}/foto.jpg`);
      if (!fotoR) continue;
      const foto = await fotoR.blob();
      let original = null;
      if (p.original_guardada) {
        const or = await fetchGitFicheiro(p.original_guardada);
        if (or) original = await or.blob();
      }
      const extras = [];
      for (const rel of p.extras_guardadas || []) {
        const er = await fetchGitFicheiro(rel);
        if (er) extras.push(await er.blob());
      }
      const ficha = fichaDePacote({
        ...p,
        foto_b64: "",
        extras_b64: [],
      });
      ficha.fotoBlob = foto;
      ficha.originalBlob = original || foto;
      ficha.extrasBlobs = extras;
      ficha.foto_final = p.foto_final || `anuncios/${id}/foto.jpg`;
      ficha.original_guardada = p.original_guardada || "";
      ficha.extras_guardadas = p.extras_guardadas || [];
      try { await idbPut("fichas", ficha); mudou = true; } catch (e) {}
    }
    if (mudou && !aCorrerLocal && !aMandarVinted && !aEnviar) {
      try { pintar(await lerEstado()); } catch (e) {}
    }
  } catch (e) {
    gitLigado = gitLigado || false;
  } finally {
    aSincronizarGit = false;
  }
}

async function enviarAnuncioAoPc(ficha) {
  let via = "";
  try {
    const pacote = await fichaParaEnvio(ficha);
    if (!pacote.foto) {
      acrescentarMsgLocal("Não havia foto para enviar ao PC.");
    } else if (!podeFalarComPc()) {
      acrescentarMsgLocal("À espera do computador. Deixa o site das fotos aberto no PC.");
    } else {
      const r = await fetchTempo(apiUrl("api/anuncio"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pacote),
      }, 45000);
      const j = await r.json().catch(() => ({}));
      if (r.ok && j.ok !== false) via = "servidor";
      else acrescentarMsgLocal(`O PC recusou o anúncio (${r.status}).`);
    }
  } catch (e) {
    acrescentarMsgLocal(`Não enviei ao PC: ${e.message || e}`);
  }
  try {
    const git = await enviarAnuncioAoGit(ficha);
    if (git) via = via || "git";
  } catch (e) {}
  try {
    if (lerSala()) {
      await sincronizarSala();
      via = via || "sala";
    }
  } catch (e) {}
  return via;
}

async function enviarPendentesAoPc() {
  if (modo !== "servidor" || aEnviarPc) return;
  aEnviarPc = true;
  try {
    let fichas = [];
    try { fichas = await idbTodos("fichas"); } catch (e) { return; }
    if (!fichas.length) return;
    let ids = new Set();
    try {
      const data = await fetchTempo(apiUrl("api/estado"), { cache: "no-store" }, 8000).then((r) => r.json());
      ids = new Set([...(data.prontas || []), ...(data.revisao || [])].map((f) => String(f.id)));
    } catch (e) {
      return;
    }
    for (const f of fichas) {
      if (!f?.id || ids.has(String(f.id)) || !f.fotoBlob) continue;
      const via = await enviarAnuncioAoPc(f);
      if (via) ids.add(String(f.id));
    }
  } finally {
    aEnviarPc = false;
  }
}

function fichaDePacote(p) {
  const foto = b64ParaBlob(p.foto_b64 || p.foto);
  const original = b64ParaBlob(p.original_b64 || p.original);
  const extras = (p.extras_b64 || p.extras || []).map(b64ParaBlob).filter(Boolean);
  return {
    id: p.id,
    hash: p.id,
    ficheiro_original: p.ficheiro_original || "telemovel.jpg",
    fotoBlob: foto,
    originalBlob: original || foto,
    extrasBlobs: extras,
    foto_final: p.foto_final,
    original_guardada: p.original_guardada,
    extras_guardadas: p.extras_guardadas || [],
    analise: p.analise || {},
    precisa_revisao: Boolean(p.precisa_revisao),
    motivos_revisao: p.motivos_revisao || [],
    pasta: p.pasta || "saida",
    fonte_foto: p.fonte_foto,
    custo_usd: p.custo_usd || 0,
    erros: p.erros || [],
    processado_em: p.processado_em,
    origem: p.origem || "telemovel",
  };
}

async function fetchGemini(modelo, corpo, ms) {
  const chave = lerChaves().gemini.trim();
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": chave },
      body: JSON.stringify(corpo),
      signal: ctrl.signal,
    });
  } catch (e) {
    if (e.name === "AbortError") throw new Error("O Gemini demorou demasiado. Tenta outra vez.");
    throw e;
  } finally {
    clearTimeout(t);
  }
}

async function analisarGemini(blob) {
  const chave = lerChaves().gemini.trim();
  if (!chave) throw new Error("Falta a chave Gemini. Abre Chaves.");
  const jpeg = await paraJpeg(blob, 2048, 0.88);
  const corpo = {
    contents: [{
      role: "user",
      parts: [
        { text: PROMPT_GEMINI },
        { inlineData: { mimeType: "image/jpeg", data: await blobParaB64(jpeg) } },
      ],
    }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: "application/json",
      responseSchema: ESQUEMA_GEMINI,
    },
  };
  let ultimo = "Não consegui analisar a foto com o Gemini.";
  for (const modelo of MODELOS_GEMINI) {
    let res;
    try {
      res = await fetchGemini(modelo, corpo, 45000);
    } catch (e) {
      ultimo = String(e.message || e);
      continue;
    }
    if (res.status === 404) continue;
    if (res.status === 401 || res.status === 403) throw new Error("A chave Gemini foi recusada.");
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      ultimo = err.error?.message || `Gemini HTTP ${res.status}`;
      continue;
    }
    const data = await res.json();
    const texto = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
    if (!texto) continue;
    const analise = normalizarAnalise(parseJsonSolto(texto));
    analise.modelo_gemini = modelo;
    acrescentarGasto({ modelo, usage: data.usageMetadata || data.usage_metadata || {}, foto: false });
    return analise;
  }
  throw new Error(ultimo);
}

async function jpegDoSite(url) {
  const res = await fetch(url, { cache: "force-cache" });
  if (!res.ok) throw new Error(`Não encontrei ${url} no site.`);
  return paraJpeg(await res.blob(), 1600, 0.88);
}

async function gerarFotoCena(blob, opcoes = {}) {
  const chave = lerChaves().gemini.trim();
  if (!chave) throw new Error("Falta a chave Gemini. Abre Chaves.");
  const [produto, fundo, exemplo] = await Promise.all([
    paraJpeg(blob, 1600, 0.88),
    jpegDoSite("fundo.jpg"),
    jpegDoSite("exemplo.jpg"),
  ]);
  const parts = [
    { text: promptCena({
      corrigirDefeitos: Boolean(opcoes.corrigirDefeitos),
      pedido: opcoes.pedido || "",
      temFotoAtual: Boolean(opcoes.fotoAtual),
    }) },
    { inlineData: { mimeType: "image/jpeg", data: await blobParaB64(produto) } },
    { inlineData: { mimeType: "image/jpeg", data: await blobParaB64(fundo) } },
    { inlineData: { mimeType: "image/jpeg", data: await blobParaB64(exemplo) } },
  ];
  if (opcoes.fotoAtual) {
    const atual = await paraJpeg(opcoes.fotoAtual, 1600, 0.88);
    parts.push({ inlineData: { mimeType: "image/jpeg", data: await blobParaB64(atual) } });
  }
  const corpo = {
    contents: [{ role: "user", parts }],
    generationConfig: {
      responseModalities: ["TEXT", "IMAGE"],
      imageConfig: { aspectRatio: "3:4" },
    },
  };
  let ultimoErro = "O Gemini não devolveu a foto da cena.";
  for (const modelo of MODELOS_GEMINI_IMAGEM) {
    let res;
    try {
      res = await fetchGemini(modelo, corpo, 60000);
    } catch (e) {
      ultimoErro = String(e.message || e);
      continue;
    }
    if (res.status === 404) continue;
    if (res.status === 401 || res.status === 403) throw new Error("A chave Gemini foi recusada.");
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      ultimoErro = err.error?.message || `Gemini HTTP ${res.status}`;
      continue;
    }
    const data = await res.json();
    const geminiParts = data.candidates?.[0]?.content?.parts || [];
    for (const p of geminiParts) {
      const inline = p.inlineData || p.inline_data || {};
      if (!inline.data) continue;
      const mime = inline.mimeType || inline.mime_type || "image/png";
      const bin = atob(inline.data);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      const bruto = new Blob([bytes], { type: mime });
      const usd = acrescentarGasto({ modelo, usage: data.usageMetadata || data.usage_metadata || {}, foto: true });
      return {
        blob: await pngParaJpeg(bruto),
        incerteza: 0,
        fonte: "gemini",
        custo_usd: usd,
      };
    }
    ultimoErro = "O Gemini analisou mas não gerou a fotografia.";
  }
  throw new Error(ultimoErro);
}

function precisaRevisao(analise, foto, erros) {
  const motivos = [];
  (erros || []).forEach((e) => motivos.push(e));
  if (!analise) motivos.push("A análise da foto falhou.");
  else {
    if (analise.precisa_revisao_humana) motivos.push(analise.motivo_revisao || "O Gemini pediu revisão humana.");
    if ((analise.defeitos || []).some((d) => d.gravidade === "alta")) motivos.push("Há pelo menos um defeito grave.");
    if ((analise.confianca || 0) < LIMITE_CONFIANCA) motivos.push("A confiança da análise é baixa.");
  }
  if (!foto) motivos.push("A fotografia da cena falhou.");
  return [...new Set(motivos.filter(Boolean))];
}

function agoraIso() {
  return new Date().toISOString();
}

function slug(texto) {
  return String(texto || "foto").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[-._]+|[-._]+$/g, "").slice(0, 60) || "foto";
}

function acrescentarMsgLocal(texto) {
  ultimo = ultimo || vazioEstado();
  ultimo.estado = ultimo.estado || { mensagens: [] };
  ultimo.estado.mensagens = [...(ultimo.estado.mensagens || []), { quando: agoraIso(), texto }].slice(-80);
}

function vazioEstado() {
  const c = lerChaves();
  return {
    ok: true,
    sandbox: c.sandbox,
    tem_gemini: Boolean(c.gemini),
    tem_photoroom: Boolean(c.photoroom),
    fundo: true,
    entrada: [],
    prontas: [],
    revisao: [],
    total_processadas: 0,
    estado: { a_correr: false, atual: "", feitos: 0, total: 0, mensagens: [], erro: "" },
  };
}

async function estadoTelemovel() {
  const c = lerChaves();
  const data = vazioEstado();
  data.sandbox = c.sandbox;
  data.tem_gemini = Boolean(c.gemini);
  data.tem_photoroom = Boolean(c.photoroom);
  data.gastos = lerGastos();
  data.bot_vinted = botVinted;
  data.modo_defeitos = lerModoDefeitos();
  data.estado = {
    a_correr: aCorrerLocal,
    atual: (ultimo?.estado || {}).atual || "",
    feitos: (ultimo?.estado || {}).feitos || 0,
    total: (ultimo?.estado || {}).total || 0,
    mensagens: (ultimo?.estado || {}).mensagens || [],
    erro: (!c.gemini) ? "Falta a chave Gemini. No PC clica Enviar chave ao telemóvel." : "",
  };
  try {
    const fila = await idbTodos("fila");
    const fichas = (await idbTodos("fichas")).sort((a, b) => String(b.processado_em).localeCompare(String(a.processado_em)));
    data.entrada = fila.map((f) => f.nome);
    data.entradaItens = fila;
    data.prontas = fichas.filter((f) => !f.precisa_revisao);
    data.revisao = fichas.filter((f) => f.precisa_revisao);
    data.total_processadas = fichas.length;
  } catch (e) {
    if (ultimo) return { ...ultimo, estado: data.estado };
  }
  return data;
}

async function guardarFila(ficheiros) {
  const listaF = [...ficheiros].filter((f) => f && f.size);
  const guardados = [];
  const ignorados = [];
  if (!listaF.length) return { guardados, ignorados };
  const primeira = listaF[0];
  const blob = primeira.slice(0, primeira.size, primeira.type || "image/jpeg");
  const extras = [];
  for (const f of listaF.slice(1)) {
    extras.push(f.slice(0, f.size, f.type || "image/jpeg"));
  }
  const digest = await hashBlob(blob);
  await idbPut("fila", {
    id: `${digest.slice(0, 12)}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    nome: primeira.name || "foto.jpg",
    hash: digest,
    blob,
    extras,
    tamanho: lerTamanho(),
    criado: agoraIso(),
  });
  guardados.push(primeira.name);
  if (extras.length) {
    ignorados.push({ nome: `${extras.length} extra(s)`, motivo: "Só a primeira foto vai para o fundo. As outras vão extra para a Vinted." });
  }
  return { guardados, ignorados };
}

async function processarTelemovel() {
  const c = lerChaves();
  if (!c.gemini) {
    dialogoChaves.showModal();
    throw new Error("Falta a chave Gemini.");
  }
  if (aCorrerLocal) {
    acrescentarMsgLocal("Já estou a tratar um anúncio. Este entra a seguir.");
    return;
  }
  const fila = await idbTodos("fila");
  if (!fila.length) {
    acrescentarMsgLocal("Não há fotos novas na fila.");
    return;
  }
  aCorrerLocal = true;
  acrescentarMsgLocal(`Encontrei ${fila.length} foto(s) para tratar.`);
  ultimo = await estadoTelemovel();
  ultimo.estado.a_correr = true;
  ultimo.estado.total = fila.length;
  pintar(ultimo);
  try {
    for (let i = 0; i < fila.length; i += 1) {
      const item = fila[i];
      ultimo.estado.atual = item.nome;
      ultimo.estado.feitos = i;
      pintar(ultimo);
      const erros = [];
      let analise = null;
      let foto = null;
      acrescentarMsgLocal(`A analisar ${item.nome} com o Gemini...`);
      pintar(await estadoTelemovel());
      try {
        analise = await analisarGemini(item.blob);
        const textos = montarTextos(analise, item.tamanho || lerTamanho());
        analise = { ...analise, ...textos };
      } catch (e) {
        erros.push(String(e.message || e));
      }
      const corrigirDefeitos = lerModoDefeitos() === "corrigir";
      acrescentarMsgLocal(corrigirDefeitos
        ? `A fotografar ${item.nome} e a corrigir defeitos...`
        : `A fotografar ${item.nome} a copiar a original...`);
      pintar(await estadoTelemovel());
      try {
        foto = await gerarFotoCena(item.blob, { corrigirDefeitos });
      } catch (e) {
        erros.push(String(e.message || e));
      }
      if (!analise && !foto) {
        acrescentarMsgLocal(`${item.nome} ficou na fila. ${erros.join(" ")}`);
        continue;
      }
      const motivos = precisaRevisao(analise, foto, erros);
      const ident = `${new Date().toISOString().replace(/[-:]/g, "").slice(0, 15)}-${Date.now()}-${item.hash.slice(0, 8)}-${slug(item.nome)}`;
      await idbPut("fichas", {
        id: ident,
        hash: item.hash,
        ficheiro_original: item.nome,
        fotoBlob: foto?.blob || item.blob,
        originalBlob: item.blob,
        extrasBlobs: item.extras || [],
        modo_defeitos: lerModoDefeitos(),
        custo_usd: foto?.custo_usd || 0,
        pasta: motivos.length ? "saida/revisao" : "saida",
        precisa_revisao: motivos.length > 0,
        motivos_revisao: motivos,
        incerteza_recorte: foto ? foto.incerteza : null,
        fonte_foto: foto ? foto.fonte : null,
        sandbox: false,
        analise: analise || {},
        erros,
        processado_em: agoraIso(),
      });
      await idbDelete("fila", item.id);
      acrescentarMsgLocal(motivos.length
        ? `${item.nome} ficou para reveres à mão.`
        : `${item.nome} ficou pronta.`);
      ultimo.estado.feitos = i + 1;
      pintar(await estadoTelemovel());
    }
  } finally {
    aCorrerLocal = false;
    acrescentarMsgLocal("Processamento terminado.");
  }
  const vistos = new Set(fila.map((x) => x.id));
  const ainda = (await idbTodos("fila")).filter((x) => !vistos.has(x.id));
  if (ainda.length) await processarTelemovel();
}

async function processarFotosAgora(lista) {
  const c = lerChaves();
  if (!c.gemini) {
    dialogoChaves.showModal();
    throw new Error("Falta a chave Gemini. Abre Chaves.");
  }
  if (aCorrerLocal) {
    estadoTexto.textContent = "Já estou a tratar um anúncio. Espera que acabe.";
    return;
  }
  aCorrerLocal = true;
  aEnviar = false;
  const nome = lista[0].name || "foto.jpg";
  const original = await asBlob(lista[0]);
  const extras = [];
  for (const f of lista.slice(1)) extras.push(await asBlob(f));
  ultimo = ultimo || vazioEstado();
  ultimo.estado = {
    ...(ultimo.estado || {}),
    a_correr: true,
    atual: nome,
    feitos: 0,
    total: 1,
    erro: "",
  };
  estadoTexto.textContent = `A analisar ${nome} com o Gemini...`;
  barra.hidden = false;
  barraFill.style.width = "12%";
  acrescentarMsgLocal(`A analisar ${nome} com o Gemini...`);
  pintar(ultimo);
  const erros = [];
  let analise = null;
  let foto = null;
  try {
    try {
      analise = await analisarGemini(original);
      analise = { ...analise, ...montarTextos(analise, lerTamanho()) };
    } catch (e) {
      erros.push(String(e.message || e));
    }
    estadoTexto.textContent = `A gerar a foto de fundo...`;
    barraFill.style.width = "40%";
    acrescentarMsgLocal(`A gerar a foto de fundo de ${nome}...`);
    pintar(ultimo);
    try {
      foto = await gerarFotoCena(original, { corrigirDefeitos: lerModoDefeitos() === "corrigir" });
    } catch (e) {
      erros.push(String(e.message || e));
    }
    if (!analise && !foto) {
      throw new Error(erros.join(" ") || "O Gemini não tratou a foto.");
    }
    const motivos = precisaRevisao(analise, foto, erros);
    const ident = `${Date.now()}-${slug(nome)}`;
    const ficha = {
      id: ident,
      hash: ident,
      ficheiro_original: nome,
      fotoBlob: foto?.blob || original,
      originalBlob: original,
      extrasBlobs: extras,
      modo_defeitos: lerModoDefeitos(),
      custo_usd: foto?.custo_usd || 0,
      pasta: motivos.length ? "saida/revisao" : "saida",
      precisa_revisao: motivos.length > 0,
      motivos_revisao: motivos,
      incerteza_recorte: foto ? foto.incerteza : null,
      fonte_foto: foto ? foto.fonte : null,
      sandbox: false,
      analise: analise || {},
      erros,
      processado_em: agoraIso(),
    };
    try {
      ficha.fotoBlob = await paraJpeg(ficha.fotoBlob, 1200, 0.8);
      if (ficha.originalBlob) ficha.originalBlob = await paraJpeg(ficha.originalBlob, 900, 0.72);
      ficha.extrasBlobs = await Promise.all((ficha.extrasBlobs || []).map((b) => paraJpeg(b, 900, 0.72)));
    } catch (e) {}
    try {
      await idbPut("fichas", ficha);
    } catch (e) {
      acrescentarMsgLocal(`Anúncio gerado; não gravei no browser: ${e.message}`);
    }
    aba = motivos.length ? "revisao" : "prontas";
    abas.querySelectorAll(".aba").forEach((b) => b.classList.toggle("ativa", b.dataset.aba === aba));
    let data;
    try {
      data = await estadoTelemovel();
    } catch (e) {
      data = vazioEstado();
    }
    const tem = [...(data.prontas || []), ...(data.revisao || [])].some((f) => f.id === ident);
    if (!tem) {
      if (motivos.length) data.revisao = [ficha, ...(data.revisao || [])];
      else data.prontas = [ficha, ...(data.prontas || [])];
    }
    aCorrerLocal = false;
    pintar(data);
    barra.hidden = false;
    barraFill.style.width = "100%";
    estadoTexto.textContent = "A enviar o anúncio para o computador...";
    if (modo !== "servidor") modo = await detetarModo();
    let via = await enviarAnuncioAoPc(ficha);
    if (!via) {
      modo = await detetarModo();
      via = await enviarAnuncioAoPc(ficha);
    }
    if (via) {
      estadoTexto.textContent = motivos.length
        ? "Anúncio no telemóvel e no PC — ficou para reveres."
        : "Anúncio no telemóvel e no PC. No computador clica Copiar para a Vinted.";
      acrescentarMsgLocal("Anúncio igual no telemóvel e no PC.");
    } else {
      estadoTexto.textContent = "Anúncio neste telemóvel. Deixa o site aberto no PC — envio sozinho quando ligar.";
    }
  } finally {
    aCorrerLocal = false;
  }
}

async function aprovarLocal(id) {
  const ficha = await idbGet("fichas", id);
  if (!ficha) throw new Error("Não encontrei essa ficha.");
  ficha.precisa_revisao = false;
  ficha.pasta = "saida";
  ficha.aprovado_em = agoraIso();
  await idbPut("fichas", ficha);
}

async function detetarModo() {
  apiBase = "";
  try {
    const res = await fetchTempo("api/estado", { cache: "no-store" }, 2000);
    if (res.ok && (await res.json())?.ok) return "servidor";
  } catch (e) {}
  const guardado = lerApiUrl();
  if (/^https:\/\//i.test(guardado)) {
    try {
      const res = await fetchTempo(`${guardado}/api/estado`, { cache: "no-store" }, 8000);
      if (res.ok && (await res.json())?.ok) {
        apiBase = guardado;
        return "servidor";
      }
    } catch (e) {}
  }
  if (await descobrirPc()) return "servidor";
  return "telemovel";
}

function fundirLocalNoServidor(data, local) {
  const ids = new Set([...(data.prontas || []), ...(data.revisao || [])].map((f) => String(f.id)));
  for (const f of [...(local.prontas || []), ...(local.revisao || [])]) {
    if (!f?.id || ids.has(String(f.id))) continue;
    if (f.precisa_revisao) data.revisao = [f, ...(data.revisao || [])];
    else data.prontas = [f, ...(data.prontas || [])];
  }
  return data;
}

async function lerEstado() {
  const local = await estadoTelemovel();
  if (modo !== "servidor") return local;
  try {
    const res = await fetchTempo(apiUrl("api/estado"), { cache: "no-store" }, 8000);
    if (!res.ok) return local;
    return fundirLocalNoServidor(await res.json(), local);
  } catch (e) {
    return local;
  }
}

function pintar(data) {
  ultimo = data;
  const estado = data.estado || {};
  const aCorrer = Boolean(estado.a_correr);
  const juntos = modo === "servidor" || Boolean(apiBase) || salaLigada || gitLigado;
  olho.textContent = juntos
    ? (eTelemovel() ? "Fotos · iguais no PC" : "Fotos · iguais no telemóvel")
    : "Fotos das sapatilhas";

  const gastos = data.gastos || lerGastos();
  selos.innerHTML = [
    juntos
      ? `<span class="selo ok"><span class="luz"></span>Telemóvel e PC juntos</span>`
      : `<span class="selo aviso"><span class="luz"></span>Telemóvel e PC separados</span>`,
    data.tem_gemini ? `<span class="selo ok"><span class="luz"></span>Gemini ligado</span>` : `<span class="selo aviso"><span class="luz"></span>Falta Gemini</span>`,
    data.fundo ? `<span class="selo ok"><span class="luz"></span>Cena do exemplo</span>` : `<span class="selo aviso"><span class="luz"></span>Falta fundo ou exemplo</span>`,
    botVinted || data.bot_vinted ? `<span class="selo ok"><span class="luz"></span>Bot Vinted</span>` : `<span class="selo aviso"><span class="luz"></span>Bot Vinted ausente</span>`,
    `<span class="selo gasto">Hoje ${esc(euro(gastos.hoje?.usd))} · total ${esc(euro(gastos.usd))}</span>`,
  ].join("");
  const radioModo = document.querySelector(`input[name=modo-defeitos][value="${lerModoDefeitos()}"]`);
  if (radioModo) radioModo.checked = true;

  numeros.innerHTML = [
    ["Na fila", (data.entrada || []).length],
    ["Prontas", (data.prontas || []).length],
    ["Para rever", (data.revisao || []).length],
  ].map(([nome, n]) => `<div class="numero"><b>${n}</b><span>${nome}</span></div>`).join("");

  if (aCorrer) {
    const total = estado.total || 0;
    const feitos = estado.feitos || 0;
    estadoTexto.textContent = estado.atual
      ? `A tratar ${estado.atual} (${feitos}/${total})`
      : "A começar...";
    barra.hidden = false;
    barraFill.style.width = `${total ? Math.round((feitos / total) * 100) : 8}%`;
  } else if (aEnviar) {
    barra.hidden = false;
    barraFill.style.width = barraFill.style.width || "10%";
  } else if (estado.erro) {
    estadoTexto.textContent = estado.erro;
    barra.hidden = true;
  } else if ((data.entrada || []).length) {
    estadoTexto.textContent = `${data.entrada.length} foto(s) à espera. Carrega em processar.`;
    barra.hidden = true;
  } else {
    estadoTexto.textContent = "À espera de fotos novas.";
    barra.hidden = true;
  }

  processar.hidden = aCorrer || !(data.entrada || []).length;
  processar.disabled = aCorrer || aEnviar;
  processar.textContent = aCorrer ? "A processar..." : "Processar fotos novas";
  log.innerHTML = (estado.mensagens || []).slice().reverse().slice(0, 8)
    .map((m) => `<li>${esc(m.texto)}</li>`).join("");
  pintarLista(data);
  pintarRascunho();
}

function defeitosHtml(analise) {
  const listaDef = analise?.defeitos || [];
  if (!listaDef.length) return "<p class=\"meta\">Sem defeitos visíveis na análise.</p>";
  return `<ul class="defeitos">${listaDef.map((d) =>
    `<li class="${esc(d.gravidade)}"><b>${esc(corrigirUtf8(d.zona))}</b> · ${esc(corrigirUtf8(d.tipo))} · ${esc(d.gravidade)}${d.descricao ? ` — ${esc(corrigirUtf8(d.descricao))}` : ""}</li>`
  ).join("")}</ul>`;
}

function fotoSrc(ficha) {
  if (ficha.fotoBlob) return blobUrl(ficha.id, ficha.fotoBlob);
  return urlFicheiro(ficha.foto_final);
}

function extrasHtml(ficha) {
  const extras = ficha.extrasBlobs || [];
  if (extras.length) {
    const thumbs = extras.map((blob, i) => {
      const src = blobUrl(`${ficha.id}-x${i}`, blob);
      return src ? `<img src="${esc(src)}" alt="extra ${i + 1}">` : "";
    }).join("");
    return `<div class="extras">${thumbs}<p class="meta">${extras.length} extra(s) vão para a Vinted sem fundo</p></div>`;
  }
  const rels = ficha.extras_guardadas || [];
  if (!rels.length) return "";
  const thumbs = rels.map((rel, i) => {
    const src = urlFicheiro(rel);
    return src ? `<img src="${esc(src)}" alt="extra ${i + 1}">` : "";
  }).join("");
  return `<div class="extras">${thumbs}<p class="meta">${rels.length} extra(s) vão para a Vinted sem fundo</p></div>`;
}

function cartao(ficha, rever) {
  const a = ficha.analise || {};
  const foto = fotoSrc(ficha);
  const motivos = (ficha.motivos_revisao || []).join(" · ");
  return `
    <article class="cartao" data-id="${esc(ficha.id)}">
      <img src="${esc(foto)}" alt="${esc(a.titulo_en || ficha.ficheiro_original || "par")}">
      <div>
        <h2>${esc(a.titulo_en || ficha.ficheiro_original || "Sem título")}</h2>
        <p class="meta">${esc(corrigirUtf8(a.marca || "marca?"))} · ${esc(corrigirUtf8(a.modelo_provavel || "modelo?"))} · ${esc(corrigirUtf8(a.cor || "cor?"))} · tamanho ${esc(corrigirUtf8(a.tamanho || "?"))}</p>
        <p>${esc(corrigirUtf8(a.estado_geral || ""))}</p>
        ${defeitosHtml(a)}
        <p class="meta">Confiança da análise ${esc(a.confianca ?? "—")}</p>
        ${motivos ? `<p class="meta">${esc(motivos)}</p>` : ""}
        ${extrasHtml(ficha)}
        <label>Título
          <input class="texto" data-campo="titulo" value="">
        </label>
        <label>Descrição
          <textarea class="texto" data-campo="descricao" rows="4"></textarea>
        </label>
        <div class="linha-botoes">
          <button type="button" class="btn pequeno principal" data-acao="copiar-tudo">Copiar tudo</button>
          <button type="button" class="btn pequeno" data-acao="copiar-titulo">Copiar título</button>
          <button type="button" class="btn pequeno" data-acao="copiar-descricao">Copiar descrição</button>
          <button type="button" class="btn pequeno" data-acao="guardar-foto">Guardar foto</button>
          <button type="button" class="btn pequeno principal" data-acao="mandar-vinted">Copiar para a Vinted</button>
          ${eTelemovel() ? `<button type="button" class="btn pequeno" data-acao="mandar-pc">Mandar para o PC</button>` : ""}
          <button type="button" class="btn pequeno" data-acao="corrigir">Corrigir foto</button>
          <button type="button" class="btn pequeno" data-acao="repetir">Repetir fotos</button>
          ${rever ? `<button type="button" class="btn pequeno" data-acao="aprovar">Aprovar</button>` : ""}
          <button type="button" class="btn pequeno" data-acao="apagar">Apagar</button>
        </div>
      </div>
    </article>`;
}

function pintarLista(data) {
  if (aba === "entrada") {
    const nomes = data.entrada || [];
    lista.innerHTML = nomes.length
      ? `<div class="cartao uma-coluna"><div><h2>Fotos novas</h2><ul class="defeitos">${nomes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div></div>`
      : `<p class="vazio">Ainda não há fotos na fila.</p>`;
    return;
  }
  const itens = aba === "revisao" ? (data.revisao || []) : (data.prontas || []);
  lista.innerHTML = itens.length
    ? itens.map((f) => cartao(f, aba === "revisao")).join("")
    : `<p class="vazio">${aba === "revisao" ? "Nada à espera de revisão." : (eTelemovel() ? "Ainda não há fotos prontas." : "Ainda não há fotos do telemóvel. Clica Enviar chave ao telemóvel e abre o QR no mesmo Wi-Fi.")}</p>`;
  lista.querySelectorAll(".cartao").forEach((el) => {
    const ficha = itens.find((f) => f.id === el.dataset.id);
    const a = ficha?.analise || {};
    const titulo = el.querySelector("[data-campo=titulo]");
    const descricao = el.querySelector("[data-campo=descricao]");
    if (titulo) titulo.value = corrigirUtf8(a.titulo_en || "");
    if (descricao) descricao.value = corrigirUtf8(a.descricao_pt || "");
  });
}

async function atualizar() {
  if (aAtualizar || aCorrerLocal || aEnviar || aMandarVinted) return;
  aAtualizar = true;
  try {
    pintar(await lerEstado());
  } catch (e) {
    if (!ultimo) estadoTexto.textContent = "Não consegui falar com o site.";
  } finally {
    aAtualizar = false;
  }
}

function exigirTamanho() {
  const tamanho = lerTamanho();
  if (tamanho) {
    gravarTamanho(tamanho);
    return tamanho;
  }
  estadoTexto.textContent = "Indica o tamanho antes de meter as fotos.";
  document.getElementById("tamanho-anuncio")?.focus();
  return "";
}

function nomeJpeg(nome) {
  const base = String(nome || "foto.jpg").replace(/\.[^.]+$/, "").trim() || "foto";
  return `${base}.jpg`;
}

async function ficheiroParaEnvio(f) {
  try {
    const jpeg = await paraJpeg(f, 1800, 0.86);
    return new File([jpeg], nomeJpeg(f.name), { type: "image/jpeg", lastModified: Date.now() });
  } catch (e) {
    const tipo = String(f.type || "");
    const nome = String(f.name || "");
    if (tipo.includes("jpeg") || tipo.includes("jpg") || /\.jpe?g$/i.test(nome)) return f;
    throw new Error("Não consegui ler uma das fotos. Se for HEIC, abre-a e guarda em JPEG.");
  }
}

async function postJson(url, body, timeoutMs = 45000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const corpo = await res.json().catch(() => ({}));
    if (!res.ok || corpo.ok === false) {
      throw new Error(corpo.erro || `O site não aceitou o pedido (${res.status}).`);
    }
    return corpo;
  } catch (e) {
    if (e.name === "AbortError") throw new Error("O envio das fotos demorou demasiado.");
    throw e;
  } finally {
    clearTimeout(t);
  }
}

async function enviarFicheiros(ficheiros) {
  const listaF = [...ficheiros].filter((f) => f && f.size);
  if (!listaF.length) {
    estadoTexto.textContent = "Não recebi nenhuma foto. Tenta outra vez.";
    return;
  }
  if (!lerTamanho()) {
    rascunhoFotos = listaF;
    pintarRascunho();
    estadoTexto.textContent = "Fotos prontas. Indica o tamanho e clica em Tratar anúncio.";
    document.getElementById("tamanho-anuncio")?.focus();
    return;
  }
  gravarTamanho(lerTamanho());
  aEnviar = true;
  processar.disabled = true;
  const extra = listaF.length > 1 ? ` A escolhida vai para o fundo (${listaF.length - 1} extra).` : "";
  try {
    const lista = [];
    for (let i = 0; i < listaF.length; i += 1) {
      estadoTexto.textContent = `A preparar foto ${i + 1}/${listaF.length}...${extra}`;
      lista.push(await ficheiroParaEnvio(listaF[i]));
    }
    estadoTexto.textContent = `A tratar a foto do fundo...${extra}`;
    await processarFotosAgora(lista);
  } catch (e) {
    estadoTexto.textContent = String(e.message || e);
    if (!rascunhoFotos.length) rascunhoFotos = listaF;
  }
  aEnviar = false;
  pintarRascunho();
}

function preencherChaves() {
  const c = lerChaves();
  document.getElementById("chave-gemini").value = c.gemini;
  const gitCampo = document.getElementById("chave-github");
  if (gitCampo) gitCampo.value = lerGitToken();
}

function fecharDialogosFotos() {
  dialogoFotos?.close();
  dialogoMais?.close();
  dialogoEscolher?.close();
}

function limparUrlsEscolha() {
  urlsEscolha.forEach((u) => URL.revokeObjectURL(u));
  urlsEscolha.length = 0;
}

function listaComPrincipal() {
  const lista = rascunhoFotos.slice();
  if (lista.length < 2) return lista;
  const i = Math.max(0, Math.min(principalIndex, lista.length - 1));
  return [lista[i], ...lista.filter((_, k) => k !== i)];
}

function pintarEscolha() {
  const grelha = document.getElementById("grelha-escolher");
  if (!grelha) return;
  limparUrlsEscolha();
  grelha.innerHTML = rascunhoFotos.map((f, i) => {
    const url = URL.createObjectURL(f);
    urlsEscolha.push(url);
    const ativa = i === principalIndex;
    return `<button type="button" class="escolha${ativa ? " ativa" : ""}" data-i="${i}">
      <img src="${url}" alt="Foto ${i + 1}">
      <span>${ativa ? "Fundo" : "Extra"}</span>
    </button>`;
  }).join("");
}

function abrirEscolherPrincipal() {
  if (rascunhoFotos.length <= 1) {
    enviarRascunho();
    return;
  }
  dialogoFotos?.close();
  dialogoMais?.close();
  principalIndex = Math.max(0, Math.min(principalIndex, rascunhoFotos.length - 1));
  pintarEscolha();
  if (dialogoEscolher && !dialogoEscolher.open) dialogoEscolher.showModal();
}

function copiarFicheiro(f) {
  try {
    return new File([f], f.name || `foto-${Date.now()}.jpg`, { type: f.type || "image/jpeg", lastModified: Date.now() });
  } catch (e) {
    return f.slice(0, f.size, f.type || "image/jpeg");
  }
}

function pintarRascunho() {
  const btn = document.getElementById("tratar-rascunho");
  if (!btn) return;
  const n = rascunhoFotos.length;
  btn.hidden = !n || aEnviar;
  if (n) btn.textContent = n > 1 ? `Tratar anúncio (${n} fotos)` : "Tratar anúncio";
}

function textoMaisFotos() {
  const n = rascunhoFotos.length;
  const el = document.getElementById("mais-texto");
  const tit = document.getElementById("mais-titulo");
  if (tit) tit.textContent = n ? `Fotos (${n})` : "Fotos";
  if (!el) return;
  if (n >= 7) {
    el.textContent = `Já tens ${n} fotos. Trata o anúncio ou tira mais.`;
  } else if (n === 1) {
    el.textContent = "Já tens 1 foto. Tira a seguinte (objetivo: 7) e no fim trata o anúncio.";
  } else {
    el.textContent = `Já tens ${n} fotos. Tira a seguinte (objetivo: 7) e no fim escolhes o fundo.`;
  }
}

function abrirMenuFotos() {
  aAdicionarExtra = false;
  aRepetirPrincipal = false;
  pickModo = "novo";
  dialogoFotos?.showModal();
}

function abrirMaisFotos() {
  textoMaisFotos();
  dialogoFotos?.close();
  dialogoEscolher?.close();
  if (dialogoMais && !dialogoMais.open) dialogoMais.showModal();
}

function receberFotos(ficheiros, origem) {
  const lista = [...(ficheiros || [])].filter((f) => f && f.size).map(copiarFicheiro);
  if (!lista.length) {
    estadoTexto.textContent = "Não recebi nenhuma foto. Tenta outra vez.";
    if (rascunhoFotos.length) abrirMaisFotos();
    return;
  }
  if (origem === "principal") {
    rascunhoFotos = [lista[0], ...rascunhoFotos.slice(1)];
  } else if (origem === "extra" || origem === "camara" || aAdicionarExtra) {
    rascunhoFotos.push(...lista);
    aAdicionarExtra = false;
  } else {
    rascunhoFotos = lista;
  }
  aRepetirPrincipal = false;
  principalIndex = Math.min(principalIndex, Math.max(0, rascunhoFotos.length - 1));
  pintarRascunho();
  const n = rascunhoFotos.length;
  const sequencia = origem === "camara" || origem === "extra";
  if (sequencia) {
    estadoTexto.textContent = n >= 7
      ? `Tenho ${n} fotos. Podes tratar o anúncio ou tirar mais.`
      : `Tenho ${n} foto${n === 1 ? "" : "s"}. Tira a seguinte (objetivo: 7) ou trata já.`;
    abrirMaisFotos();
    return;
  }
  if (n > 1) {
    estadoTexto.textContent = `Tenho ${n} fotos. Escolhe qual vai para o fundo.`;
    abrirEscolherPrincipal();
    return;
  }
  estadoTexto.textContent = "Tenho a foto principal.";
  if (lerTamanho()) {
    enviarRascunho();
    return;
  }
  fecharDialogosFotos();
  estadoTexto.textContent += " Indica o tamanho e clica em Tratar anúncio.";
  document.getElementById("tamanho-anuncio")?.focus();
}

async function repetirFicha(id) {
  let original = null;
  let extras = [];
  let nome = "foto.jpg";
  if (modo === "telemovel") {
    const ficha = await idbGet("fichas", id);
    if (!ficha) throw new Error("Não encontrei esse par.");
    original = ficha.originalBlob || ficha.fotoBlob;
    extras = ficha.extrasBlobs || [];
    nome = ficha.ficheiro_original || nome;
  } else {
    const ficha = fichaPorId(id);
    if (!ficha) throw new Error("Não encontrei esse par.");
    original = await blobOriginal(ficha);
    extras = await blobsExtras(ficha);
    nome = ficha.ficheiro_original || nome;
  }
  if (!original) throw new Error("Não tenho a foto original para repetir.");
  const tipo = original.type || "image/jpeg";
  const lista = [
    new File([original], nome, { type: tipo, lastModified: Date.now() }),
    ...extras.map((b, i) => new File([b], `extra-${i + 1}.jpg`, { type: b.type || "image/jpeg", lastModified: Date.now() })),
  ];
  estadoTexto.textContent = "A repetir o anúncio com as mesmas fotos...";
  await enviarFicheiros(lista);
}

async function enviarRascunho() {
  if (!rascunhoFotos.length) {
    estadoTexto.textContent = "Ainda não há fotos. Clica em Novo anúncio.";
    return;
  }
  if (!lerTamanho()) {
    pintarRascunho();
    estadoTexto.textContent = "Indica o tamanho para eu tratar as fotos.";
    document.getElementById("tamanho-anuncio")?.focus();
    return;
  }
  const lista = listaComPrincipal();
  rascunhoFotos = [];
  principalIndex = 0;
  aAdicionarExtra = false;
  limparUrlsEscolha();
  fecharDialogosFotos();
  pintarRascunho();
  await enviarFicheiros(lista);
}

function reciclarCamara(el) {
  if (!el?.dataset?.camara) return;
  const clone = el.cloneNode(true);
  clone.value = "";
  el.replaceWith(clone);
}

function aplicarPick(el) {
  const files = [...(el.files || [])];
  pickModo = el.dataset.pick || "novo";
  aAdicionarExtra = pickModo === "extra";
  aRepetirPrincipal = pickModo === "principal";
  const origem = pickModo === "principal" ? "principal" : (pickModo === "extra" ? "extra" : (el.dataset.camara ? "camara" : "galeria"));
  reciclarCamara(el);
  receberFotos(files, origem);
}

document.addEventListener("change", (e) => {
  const el = e.target;
  if (!(el instanceof HTMLInputElement) || !el.classList.contains("pick")) return;
  aplicarPick(el);
});
document.getElementById("fechar-fotos")?.addEventListener("click", () => {
  dialogoFotos?.close();
  if (rascunhoFotos.length) {
    pintarRascunho();
    abrirMaisFotos();
  }
});
document.getElementById("mais-tratar")?.addEventListener("click", () => {
  if (rascunhoFotos.length > 1) abrirEscolherPrincipal();
  else enviarRascunho();
});
document.getElementById("tratar-rascunho")?.addEventListener("click", () => {
  if (rascunhoFotos.length > 1) abrirEscolherPrincipal();
  else enviarRascunho();
});
document.getElementById("grelha-escolher")?.addEventListener("click", (e) => {
  const botao = e.target.closest("[data-i]");
  if (!botao) return;
  principalIndex = Number(botao.dataset.i) || 0;
  pintarEscolha();
});
document.getElementById("escolher-tratar")?.addEventListener("click", () => enviarRascunho());
document.getElementById("fechar-escolher")?.addEventListener("click", () => {
  dialogoEscolher?.close();
  pintarRascunho();
  if (rascunhoFotos.length) abrirMaisFotos();
});

["dragenter", "dragover"].forEach((ev) => {
  drop.addEventListener(ev, (e) => {
    e.preventDefault();
    drop.classList.add("por-cima");
  });
});
["dragleave", "drop"].forEach((ev) => {
  drop.addEventListener(ev, (e) => {
    e.preventDefault();
    drop.classList.remove("por-cima");
  });
});
drop.addEventListener("drop", (e) => receberFotos(e.dataTransfer.files, "galeria"));

document.getElementById("abrir-chaves").addEventListener("click", () => {
  preencherChaves();
  dialogoChaves.showModal();
});
document.getElementById("ligar-telemovel")?.addEventListener("click", async () => {
  try {
    let chave = lerChaves().gemini;
    let git = lerGitToken();
    if (modo === "servidor") {
      try {
        const corpo = await fetchTempo("api/chave-local", { cache: "no-store" }, 4000).then((r) => r.json());
        if (!chave) {
          chave = String(corpo.gemini || "").trim();
          if (chave) gravarChaves({ gemini: chave, photoroom: "", sandbox: false });
        }
        if (!git) {
          git = String(corpo.github || "").trim();
          if (git) gravarGitToken(git);
        }
      } catch (e) {}
    }
    if (!chave) {
      estadoTexto.textContent = "Não há chave Gemini para enviar. Grava-a em Chaves no computador.";
      return;
    }
    const info = await fetchTempo("api/pc-info", { cache: "no-store" }, 4000).then((r) => r.json()).catch(() => ({}));
    const lan = String(info.url || "").replace(/\/$/, "");
    if (lan) gravarPcUrl(lan);
    urlLigar = `${PAGINA_TELEMOVEL}#g=${encodeURIComponent(chave)}`;
    const qr = document.getElementById("qr-ligar");
    const txt = document.getElementById("url-ligar");
    if (qr) qr.src = `https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=8&data=${encodeURIComponent(urlLigar)}`;
    if (txt) txt.textContent = urlLigar;
    await navigator.clipboard.writeText(urlLigar).catch(() => {});
    document.getElementById("dialogo-ligar")?.showModal();
    estadoTexto.textContent = "Ligação copiada. Abre o site oficial no telemóvel. Com este PC ligado, os anúncios ficam iguais nos dois.";
  } catch (e) {
    estadoTexto.textContent = String(e.message || e);
  }
});
document.getElementById("copiar-ligar")?.addEventListener("click", async () => {
  if (!urlLigar) return;
  await navigator.clipboard.writeText(urlLigar).catch(() => {});
  estadoTexto.textContent = "Ligação copiada.";
});
document.getElementById("fechar-ligar")?.addEventListener("click", () => {
  document.getElementById("dialogo-ligar")?.close();
});
document.getElementById("fechar-chaves").addEventListener("click", () => dialogoChaves.close());
formChaves.addEventListener("submit", (e) => {
  e.preventDefault();
  gravarChaves({
    gemini: document.getElementById("chave-gemini").value,
    photoroom: "",
    sandbox: false,
  });
  const gitCampo = document.getElementById("chave-github")?.value.trim();
  if (gitCampo) gravarGitToken(gitCampo);
  dialogoChaves.close();
  atualizar();
});

document.getElementById("novo-anuncio").addEventListener("click", () => {
  aAdicionarExtra = false;
  aRepetirPrincipal = false;
  pickModo = "novo";
  if (rascunhoFotos.length) {
    abrirMaisFotos();
    return;
  }
  abrirMenuFotos();
});
document.getElementById("tamanho-anuncio")?.addEventListener("change", () => {
  gravarTamanho(lerTamanho());
  if (!rascunhoFotos.length || !lerTamanho()) return;
  if (rascunhoFotos.length > 1) abrirEscolherPrincipal();
  else enviarRascunho();
});
document.getElementById("tamanho-anuncio")?.addEventListener("blur", () => gravarTamanho(lerTamanho()));
document.getElementById("tamanho-anuncio")?.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  gravarTamanho(lerTamanho());
  if (rascunhoFotos.length > 1) abrirEscolherPrincipal();
  else if (rascunhoFotos.length) enviarRascunho();
  else abrirMenuFotos();
});

processar.addEventListener("click", async () => {
  if (!exigirTamanho()) return;
  processar.disabled = true;
  estadoTexto.textContent = "A começar o processamento...";
  try {
    if (modo === "servidor") {
      await fetch(apiUrl("api/opcoes"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          corrigir_defeitos: lerModoDefeitos() === "corrigir",
          tamanho: lerTamanho(),
        }),
      }).catch(() => {});
      const res = await fetch(apiUrl("api/processar"), { method: "POST" });
      const corpo = await res.json().catch(() => ({}));
      if (!res.ok || corpo.ok === false) {
        estadoTexto.textContent = corpo.erro || "Não consegui começar.";
        processar.disabled = false;
      }
    } else {
      await processarTelemovel();
    }
  } catch (e) {
    estadoTexto.textContent = String(e.message || e);
    processar.disabled = false;
  }
  await atualizar();
});

abas.addEventListener("click", (e) => {
  const botao = e.target.closest("[data-aba]");
  if (!botao) return;
  aba = botao.dataset.aba;
  abas.querySelectorAll(".aba").forEach((b) => b.classList.toggle("ativa", b === botao));
  if (ultimo) pintarLista(ultimo);
});

lista.addEventListener("click", async (e) => {
  const botao = e.target.closest("[data-acao]");
  if (!botao) return;
  const cartaoEl = botao.closest(".cartao");
  const titulo = cartaoEl.querySelector("[data-campo=titulo]")?.value || "";
  const descricao = cartaoEl.querySelector("[data-campo=descricao]")?.value || "";
  if (botao.dataset.acao === "copiar-tudo") {
    await navigator.clipboard.writeText(`${titulo}\n\n${descricao}`.trim());
    botao.textContent = "Tudo copiado";
  }
  if (botao.dataset.acao === "copiar-titulo") {
    await navigator.clipboard.writeText(titulo);
    botao.textContent = "Título copiado";
  }
  if (botao.dataset.acao === "copiar-descricao") {
    await navigator.clipboard.writeText(descricao);
    botao.textContent = "Descrição copiada";
  }
  if (botao.dataset.acao === "guardar-foto") {
    const img = cartaoEl.querySelector("img");
    if (!img?.src) return;
    const a = document.createElement("a");
    a.href = img.src;
    a.download = `${cartaoEl.dataset.id || "sapatilhas"}.jpg`;
    a.click();
  }
  if (botao.dataset.acao === "mandar-pc") {
    botao.disabled = true;
    botao.textContent = "A enviar...";
    try {
      let ficha = [...(ultimo?.prontas || []), ...(ultimo?.revisao || [])].find((f) => f.id === cartaoEl.dataset.id);
      if (modo === "telemovel") {
        ficha = (await idbGet("fichas", cartaoEl.dataset.id)) || ficha;
      } else if (ficha && !ficha.fotoBlob && ficha.foto_final) {
        ficha = {
          ...ficha,
          fotoBlob: await (await fetch(urlFicheiro(ficha.foto_final))).blob(),
          originalBlob: ficha.original_guardada ? await (await fetch(urlFicheiro(ficha.original_guardada))).blob() : null,
          extrasBlobs: await blobsExtras(ficha),
        };
      }
      if (!ficha) throw new Error("Não encontrei esse anúncio.");
      const via = await enviarAnuncioAoPc(ficha);
      botao.disabled = false;
      botao.textContent = via ? "No PC" : "Mandar para o PC";
      estadoTexto.textContent = via
        ? "As fotos estão neste computador. No PC, copia para a Vinted."
        : "Não cheguei ao PC. Abre no telemóvel o QR de Enviar chave (mesmo Wi-Fi).";
    } catch (err) {
      botao.disabled = false;
      botao.textContent = "Mandar para o PC";
      estadoTexto.textContent = String(err.message || err);
    }
    return;
  }
  if (botao.dataset.acao === "mandar-vinted") {
    aMandarVinted = true;
    botao.disabled = true;
    botao.textContent = "A preparar...";
    estadoTexto.textContent = "A preparar o anúncio para a Vinted...";
    try {
      const ficha = [...(ultimo?.prontas || []), ...(ultimo?.revisao || [])].find((f) => f.id === cartaoEl.dataset.id);
      const img = cartaoEl.querySelector("img");
      let blob = ficha?.fotoBlob;
      if (!blob && img?.src) blob = await (await fetch(img.src)).blob();
      if (!blob) throw new Error("Não encontrei a foto tratada.");
      const a = ficha?.analise || {};
      const tamanho = a.tamanho || lerTamanho();
      botao.textContent = "A juntar fotos...";
      const fotoEnvio = await paraJpeg(blob, 1000, 0.78);
      const fotos = [await blobParaB64(fotoEnvio)];
      const extras = ficha?.extrasBlobs?.length ? ficha.extrasBlobs : await blobsExtras(ficha);
      for (const extra of extras || []) {
        try {
          fotos.push(await blobParaB64(await paraJpeg(extra, 1000, 0.78)));
        } catch (errExtra) {}
      }
      const resultado = await mandarParaVinted({
        titulo,
        descricao,
        marca: a.marca || "",
        tamanho,
        cor: a.cor_en || a.cor || "",
        foto: fotos[0],
        fotos,
      });
      botao.disabled = false;
      botao.textContent = resultado === "aberto" ? "Aberto na Vinted" : "Copiado";
      estadoTexto.textContent = resultado === "aberto"
        ? "Abri a Vinted com o anúncio. Revê e publica tu."
        : "Copiei título, descrição e descarreguei as fotos.";
    } catch (err) {
      botao.disabled = false;
      botao.textContent = "Copiar para a Vinted";
      estadoTexto.textContent = String(err.message || err);
    }
    aMandarVinted = false;
  }
  if (botao.dataset.acao === "repetir") {
    botao.disabled = true;
    botao.textContent = "A repetir...";
    try {
      await repetirFicha(cartaoEl.dataset.id);
      botao.textContent = "A repetir...";
    } catch (err) {
      botao.disabled = false;
      botao.textContent = "Repetir fotos";
      estadoTexto.textContent = String(err.message || err);
    }
    return;
  }
  if (botao.dataset.acao === "corrigir") {
    corrigirId = cartaoEl.dataset.id;
    document.getElementById("pedido-corrigir").value = "";
    dialogoCorrigir.showModal();
    return;
  }
  if (botao.dataset.acao === "apagar") {
    if (!confirm("Apagar este par nos dois lados?")) return;
    try {
      apagadosSala.add(String(cartaoEl.dataset.id));
      try {
        await fetchTempo(apiUrl("api/apagar"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: cartaoEl.dataset.id }),
        }, 4000);
      } catch (e) {}
      try { await idbDelete("fichas", cartaoEl.dataset.id); } catch (e) {}
      sincronizarSala().catch(() => {});
      await atualizar();
    } catch (err) {
      estadoTexto.textContent = String(err.message || err);
    }
    return;
  }
  if (botao.dataset.acao === "aprovar") {
    botao.disabled = true;
    try {
      if (modo === "servidor") {
        const res = await fetch(apiUrl("api/aprovar"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: cartaoEl.dataset.id }),
        });
        const corpo = await res.json().catch(() => ({}));
        if (!res.ok || corpo.ok === false) throw new Error(corpo.erro || "Não consegui aprovar.");
      } else {
        await aprovarLocal(cartaoEl.dataset.id);
      }
      aba = "prontas";
      abas.querySelectorAll(".aba").forEach((b) => b.classList.toggle("ativa", b.dataset.aba === "prontas"));
      await atualizar();
    } catch (err) {
      estadoTexto.textContent = String(err.message || err);
      botao.disabled = false;
    }
  }
});

function mensagemBot(tipo, extra = {}, timeoutMs = 1500) {
  const reqId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMsg);
      reject(new Error("timeout"));
    }, timeoutMs);
    function onMsg(ev) {
      if (ev.source !== window) return;
      const d = ev.data || {};
      if (d.reqId !== reqId) return;
      if (d.type !== `${tipo}_OK`) return;
      clearTimeout(timer);
      window.removeEventListener("message", onMsg);
      if (d.ok === false) reject(new Error(d.error || "O bot recusou."));
      else resolve(d);
    }
    window.addEventListener("message", onMsg);
    window.postMessage({ source: "fotos-sapatilhas", type, reqId, ...extra }, "*");
  });
}

function eTelemovel() {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

async function descarregarJpegs(fotos) {
  for (let i = 0; i < fotos.length; i += 1) {
    const a = document.createElement("a");
    a.href = `data:image/jpeg;base64,${fotos[i]}`;
    a.download = i === 0 ? "sapatilhas.jpg" : `extra-${i}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function pingBotVinted() {
  try {
    await mensagemBot("FOTOS_SAPATILHAS_PING", {}, 2500);
    botVinted = true;
    return true;
  } catch (e) {
    botVinted = false;
    return false;
  }
}

async function mandarParaVinted({ titulo, descricao, marca, tamanho, cor, foto, fotos }) {
  const lista = fotos || (foto ? [foto] : []);
  const ligado = await pingBotVinted();
  if (ligado && !eTelemovel()) {
    estadoTexto.textContent = "A abrir a Vinted...";
    try {
      await mensagemBot("FOTOS_SAPATILHAS_ANUNCIO", {
        titulo, descricao, marca, tamanho, cor, foto: lista[0], fotos: lista,
      }, 30000);
      return "aberto";
    } catch (e) {
      if (String(e.message) === "timeout") {
        throw new Error("O bot viu o pedido mas não abriu a Vinted a tempo. Recarrega a extensão em chrome://extensions.");
      }
      throw e;
    }
  }
  await navigator.clipboard.writeText(`${titulo}\n\n${descricao}`.trim()).catch(() => {});
  await descarregarJpegs(lista);
  if (eTelemovel()) {
    estadoTexto.textContent = "Copiei título e descrição e descarreguei as fotos. No Chrome do PC o bot cola na Vinted.";
    return "copiado";
  }
  throw new Error("Copiei título e descrição e descarreguei as fotos. Recarrega a extensão em chrome://extensions (Vinted Bot Pro) e tenta outra vez neste Chrome.");
}

function fichaPorId(id) {
  return [...(ultimo?.prontas || []), ...(ultimo?.revisao || [])].find((f) => f.id === id);
}

async function blobOriginal(ficha) {
  if (ficha?.originalBlob) return ficha.originalBlob;
  if (ficha?.original_guardada) {
    const res = await fetch(urlFicheiro(ficha.original_guardada));
    if (res.ok) return res.blob();
  }
  throw new Error("Não tenho a foto original deste par. Carrega-a outra vez.");
}

async function blobsExtras(ficha) {
  if (ficha?.extrasBlobs?.length) return ficha.extrasBlobs;
  const rels = ficha?.extras_guardadas || [];
  const out = [];
  for (const rel of rels) {
    try {
      const res = await fetch(urlFicheiro(rel));
      if (res.ok) out.push(await res.blob());
    } catch (e) {}
  }
  return out;
}

async function aplicarCorrecao(id, pedido) {
  if (!pedido) throw new Error("Escreve o que o Gemini deve corrigir.");
  if (modo === "servidor") {
    const res = await fetch(apiUrl("api/corrigir"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, pedido, corrigir_defeitos: lerModoDefeitos() === "corrigir" }),
    });
    const corpo = await res.json().catch(() => ({}));
    if (!res.ok || corpo.ok === false) throw new Error(corpo.erro || "Não consegui corrigir.");
    return;
  }
  const ficha = await idbGet("fichas", id);
  if (!ficha) throw new Error("Não encontrei esse par.");
  const original = await blobOriginal(ficha);
  const foto = await gerarFotoCena(original, {
    corrigirDefeitos: lerModoDefeitos() === "corrigir" || Boolean(pedido),
    pedido,
    fotoAtual: ficha.fotoBlob || null,
  });
  ficha.fotoBlob = foto.blob;
  ficha.fonte_foto = "gemini";
  ficha.ultimo_pedido = pedido;
  ficha.processado_em = agoraIso();
  await idbPut("fichas", ficha);
  enviarAnuncioAoPc(ficha).catch(() => {});
}

document.querySelectorAll("input[name=modo-defeitos]").forEach((el) => {
  el.addEventListener("change", async () => {
    gravarModoDefeitos(el.value);
    if (modo === "servidor") {
      fetch(apiUrl("api/opcoes"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ corrigir_defeitos: el.value === "corrigir" }),
      }).catch(() => {});
    }
  });
});

document.getElementById("fechar-corrigir").addEventListener("click", () => dialogoCorrigir.close());
formCorrigir.addEventListener("submit", async (e) => {
  e.preventDefault();
  const pedido = document.getElementById("pedido-corrigir").value.trim();
  const id = corrigirId;
  dialogoCorrigir.close();
  if (!id) return;
  estadoTexto.textContent = "A gerar a correção...";
  try {
    await aplicarCorrecao(id, pedido);
    estadoTexto.textContent = `Correção feita. ${euro(lerGastos().hoje?.usd)} hoje.`;
    await atualizar();
  } catch (err) {
    estadoTexto.textContent = String(err.message || err);
  }
});

async function arranque() {
  importarChaveDaLigacao();
  try { pintar(vazioEstado()); } catch (e) {}
  await garantirChaveGuardada().catch(() => {});
  modo = await detetarModo();
  const radio = document.querySelector(`input[name=modo-defeitos][value="${lerModoDefeitos()}"]`);
  if (radio) radio.checked = true;
  const tamGuardado = localStorage.getItem(KEYS.tamanho) || "";
  if (tamGuardado && document.getElementById("tamanho-anuncio")) {
    document.getElementById("tamanho-anuncio").value = tamGuardado;
  }
  pingBotVinted().catch(() => {});
  if (eTelemovel()) document.getElementById("ligar-telemovel")?.setAttribute("hidden", "");
  document.getElementById("ajuda-entrada").textContent = "Novo anúncio → tira a sequência → escolhe o fundo. Com o PC ligado, o anúncio aparece nos dois lados.";
  if (!lerChaves().gemini) {
    estadoTexto.textContent = "Falta a chave Gemini. No PC clica Enviar chave ao telemóvel e abre o QR aqui.";
  }
  const sub = document.querySelector(".sub");
  if (sub) sub.textContent = "Site oficial no GitHub. Anúncios iguais no telemóvel e no PC. Copiar para a Vinted é no Chrome do computador.";
  if (location.protocol === "https:" && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
  atualizar().catch(() => {});
  puxarAnunciosGit().catch(() => {});
  enviarPendentesAoPc().catch(() => {});
  sincronizarSala().catch(() => {});
  if (!eTelemovel() && !lerSala()) criarSala().catch(() => {});
  setInterval(() => {
    if (aCorrerLocal || aEnviar || aMandarVinted || aAtualizar) return;
    atualizar();
  }, 2500);
  setInterval(() => {
    if (aCorrerLocal || aEnviar || aMandarVinted || aSincronizarGit) return;
    puxarAnunciosGit().catch(() => {});
  }, 8000);
  setInterval(async () => {
    if (aCorrerLocal || aEnviar || aMandarVinted) return;
    if (modo !== "servidor") modo = await detetarModo();
    if (modo === "servidor") enviarPendentesAoPc().catch(() => {});
  }, 8000);
  setInterval(() => {
    if (aCorrerLocal || aSincronizar || aEnviar) return;
    sincronizarSala();
  }, 6000);
  setInterval(() => { pingBotVinted().catch(() => {}); }, 10000);
}

arranque();
