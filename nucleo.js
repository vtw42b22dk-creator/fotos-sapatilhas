/* Núcleo: textos, IA, fotos e memória local. */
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

function limparCorEn(texto) {
  return String(texto || "")
    .replace(/\s*\/\s*/g, " ")
    .replace(/[,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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

function coresParaVinted(analise) {
  const mapa = {
    cinzento: "Cinzento", cinza: "Cinzento", grey: "Cinzento", gray: "Cinzento",
    laranja: "Laranja", orange: "Laranja",
    branco: "Branco", white: "Branco",
    preto: "Preto", black: "Preto",
    azul: "Azul", blue: "Azul", navy: "Azul",
    bege: "Bege", beige: "Bege",
    prateado: "Prateado", prata: "Prateado", silver: "Prateado",
    castanho: "Castanho", brown: "Castanho",
    verde: "Verde", green: "Verde",
    vermelho: "Vermelho", red: "Vermelho",
    rosa: "Rosa", pink: "Rosa",
    roxo: "Roxo", purple: "Roxo",
    amarelo: "Amarelo", yellow: "Amarelo",
    dourado: "Dourado", gold: "Dourado",
    creme: "Creme", cream: "Creme",
    caqui: "Caqui", khaki: "Caqui",
  };
  const bruto = String(analise?.cor_pt || analise?.cor_en || analise?.cor || "");
  const partes = bruto.split(/[,/]| e | and /i).map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const p of partes) {
    const k = p.toLowerCase();
    if (mapa[k]) out.push(mapa[k]);
    else {
      for (const w of k.split(/\s+/)) {
        if (mapa[w]) out.push(mapa[w]);
      }
    }
  }
  return [...new Set(out)].join(", ");
}

function categoriaParaVinted(tamanho) {
  const n = Number.parseFloat(String(tamanho || "").replace(",", "."));
  if (Number.isFinite(n) && n <= 39) return "Mulher > Calçado > Sapatilhas";
  if (Number.isFinite(n) && n >= 41) return "Homem > Calçado > Sapatilhas";
  return "Calçado > Sapatilhas";
}

function tamanhoParaVinted(tamanho) {
  const s = String(tamanho || "").trim();
  if (!s || /n[aã]o vis/i.test(s)) return "";
  const m = s.match(/(\d+[.,]?\d*)/);
  return m ? m[1].replace(",", ".") : s;
}

/* ---------- textos do anúncio ---------- */

const FEMININO = {
  branco: "branca", preto: "preta", vermelho: "vermelha", amarelo: "amarela", roxo: "roxa",
  castanho: "castanha", cinzento: "cinzenta", dourado: "dourada", prateado: "prateada",
};

function solaFeminina(texto) {
  return String(texto || "").trim().replace(/[\p{L}]+/gu, (p) => FEMININO[p.toLowerCase()] || p);
}

function montarTextos(d, tamanho) {
  const t = (v) => String(v || "").trim();
  const marca = t(d?.marca);
  const modelo = t(d?.modelo_provavel);
  const tipo = t(d?.tipo_en) || "Running Shoes";
  const corEn = limparCorEn(d?.cor_en || d?.cor || "");
  const cor = t(d?.cor_pt) || corEn.toLowerCase();
  const sola = solaFeminina(d?.sola_pt);
  const leveza = t(d?.leveza).toLowerCase() === "super" ? "super" : "muito";
  const tam = t(tamanho);
  let descricao = ["Sapatilhas", marca, modelo].filter(Boolean).join(" ");
  if (cor) descricao += ` em ${cor}`;
  if (sola) descricao += ` com sola ${sola}`;
  descricao += `. Modelo ${leveza} leve, confortável e em excelente estado de conservação.`;
  if (tam) descricao += ` Tamanho ${tam}.`;
  return { titulo_en: [marca, modelo, tipo, corEn].filter(Boolean).join(" "), descricao_pt: descricao };
}

// Título, descrição, cores e categoria vazios = automáticos, calculados a partir da ficha.
const tituloDe = (d) => d.titulo || montarTextos(d, d.tamanho).titulo_en;
const descricaoDe = (d) => d.descricao || montarTextos(d, d.tamanho).descricao_pt;
const coresDe = (d) => d.cores || coresParaVinted(d).split(", ").slice(0, 2).join(", ");
const categoriaDe = (d) => d.categoria || categoriaParaVinted(d.tamanho);

function camposVinted(d) {
  return {
    titulo: tituloDe(d),
    descricao: descricaoDe(d),
    marca: d.marca || "",
    tamanho: tamanhoParaVinted(d.tamanho),
    cor: coresDe(d),
    categoria: categoriaDe(d),
    estado: d.condicao || "Muito bom",
    preco: numeroDe(d.preco) ? String(numeroDe(d.preco)) : "",
  };
}

function numeroDe(v) {
  const n = Number.parseFloat(String(v ?? "").replace(/[^\d.,-]/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}

/** Converte um anúncio da v32 (ficha.json ou memória do browser) para o formato novo. */
function docDeFichaAntiga(f, fotos) {
  const a = f.analise || {};
  const tamanho = /\d/.test(a.tamanho || "") ? String(a.tamanho).trim() : "";
  const doc = {
    id: f.id,
    tipo: "anuncio",
    criado: f.processado_em || "",
    atualizado: f.processado_em || "",
    estado: f.precisa_revisao ? "rever" : "pronta",
    marca: a.marca || "",
    modelo_provavel: a.modelo_provavel || "",
    tipo_en: a.tipo_en || "Running Shoes",
    cor_en: limparCorEn(a.cor_en || a.cor || ""),
    cor_pt: a.cor_pt || "",
    sola_pt: a.sola_pt || "",
    leveza: a.leveza || "muito",
    tamanho,
    estado_geral: a.estado_geral || "",
    defeitos: a.defeitos || [],
    confianca: a.confianca || 0,
    motivos: f.motivos_revisao || [],
    foto: fotos.foto || "",
    original: fotos.original || "",
    extras: fotos.extras || [],
    ia_usd: f.custo_usd || 0,
  };
  const auto = montarTextos(doc, tamanho);
  const igualar = (s) => solaFeminina(String(s || "").trim());
  if (a.titulo_en && a.titulo_en.trim() !== auto.titulo_en) doc.titulo = a.titulo_en.trim();
  if (a.descricao_pt && igualar(a.descricao_pt) !== igualar(auto.descricao_pt)) doc.descricao = a.descricao_pt.trim();
  return doc;
}

/* ---------- utilidades ---------- */

const agoraIso = () => new Date().toISOString();
const copia = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function canonico(v) {
  if (Array.isArray(v)) return `[${v.map(canonico).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonico(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v === undefined ? null : v);
}
const igual = (a, b) => canonico(a) === canonico(b);

function textoDoc(doc) {
  const o = {};
  Object.keys(doc).sort().forEach((k) => { if (doc[k] !== undefined) o[k] = doc[k]; });
  return `${JSON.stringify(o, null, 1)}\n`;
}

/** SHA que o git dá ao ficheiro: serve de nome da foto e evita enviar duas vezes a mesma. */
async function shaGit(bytes) {
  const cab = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const tudo = new Uint8Array(cab.length + bytes.length);
  tudo.set(cab);
  tudo.set(bytes, cab.length);
  const h = await crypto.subtle.digest("SHA-1", tudo);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesParaB64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/* ---------- memória local ---------- */

let dbAberta = null;

function abrirDB() {
  if (dbAberta) return dbAberta;
  dbAberta = new Promise((ok, falha) => {
    const r = indexedDB.open("martim-fotos", 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore("docs", { keyPath: "id" });
      r.result.createObjectStore("fotos", { keyPath: "id" });
      r.result.createObjectStore("meta", { keyPath: "id" });
    };
    r.onsuccess = () => {
      r.result.onclose = () => { dbAberta = null; };
      r.result.onversionchange = () => { r.result.close(); dbAberta = null; };
      ok(r.result);
    };
    r.onerror = () => { dbAberta = null; falha(new Error("O browser não deixou guardar neste aparelho.")); };
  });
  return dbAberta;
}

async function naDB(store, modo, fn) {
  for (let vez = 0; ; vez += 1) {
    const db = await abrirDB();
    try {
      return await new Promise((ok, falha) => {
        const tx = db.transaction(store, modo);
        let valor;
        fn(tx.objectStore(store), (v) => { valor = v; });
        tx.oncomplete = () => ok(valor);
        tx.onerror = () => falha(tx.error);
        tx.onabort = () => falha(tx.error || new Error("Não gravei neste aparelho."));
      });
    } catch (e) {
      // O iPhone às vezes fecha a base com a app em segundo plano: reabrir uma vez.
      if (vez || e?.name !== "InvalidStateError") throw e;
      dbAberta = null;
    }
  }
}

const dbLer = (s, id) => naDB(s, "readonly", (o, res) => { const r = o.get(id); r.onsuccess = () => res(r.result || null); });
const dbTodos = (s) => naDB(s, "readonly", (o, res) => { const r = o.getAll(); r.onsuccess = () => res(r.result || []); });
const dbGravar = (s, v) => naDB(s, "readwrite", (o) => { o.put(v); });

/** Lê, altera e grava na mesma transação, para dois separadores nunca se atropelarem. */
function mudarRec(id, fn) {
  return naDB("docs", "readwrite", (o, res) => {
    const r = o.get(id);
    r.onsuccess = () => {
      const rec = r.result || { id, doc: null, base: null, remoto: "" };
      if (fn(rec) !== false) o.put(rec);
      res(rec);
    };
  });
}

async function guardarFoto(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const id = await shaGit(bytes);
  await dbGravar("fotos", { id, bytes });
  return id;
}

function chaveLocal(nome) {
  return String(localStorage.getItem(`fotos_sapatilhas_${nome}`) || "").trim();
}

async function gravarChave(nome, valor) {
  const v = String(valor || "").trim();
  localStorage.setItem(`fotos_sapatilhas_${nome}`, v);
  await dbGravar("meta", { id: `chave-${nome}`, valor: v }).catch(() => {});
}

/** As chaves ficam em dois sítios: se o telemóvel limpar um, o outro repõe. */
async function reporChaves(antiga) {
  for (const nome of ["gemini", "git", "dev"]) {
    let v = chaveLocal(nome) || (await dbLer("meta", `chave-${nome}`).catch(() => null))?.valor || "";
    if (!v && antiga) v = String(antiga[nome] || "").trim();
    if (!v && nome === "dev") v = Math.random().toString(36).slice(2, 10);
    if (v) await gravarChave(nome, v);
  }
}

/** Lê a memória da v32 sem lhe mexer: fica como cópia de segurança. */
async function lerMemoriaAntiga() {
  const vazia = { fichas: [], fila: [], gemini: "", git: "" };
  try {
    if (indexedDB.databases && !(await indexedDB.databases()).some((d) => d.name === "fotos-sapatilhas")) return vazia;
    const db = await new Promise((ok, falha) => {
      const r = indexedDB.open("fotos-sapatilhas");
      r.onupgradeneeded = () => r.transaction.abort();
      r.onsuccess = () => ok(r.result);
      r.onerror = () => falha(r.error);
    });
    const ler = (s) => new Promise((ok) => {
      if (!db.objectStoreNames.contains(s)) return ok([]);
      const r = db.transaction(s, "readonly").objectStore(s).getAll();
      r.onsuccess = () => ok(r.result || []);
      r.onerror = () => ok([]);
    });
    const [fichas, fila, meta] = [await ler("fichas"), await ler("fila"), await ler("meta")];
    db.close();
    const m = (id) => meta.find((x) => x.id === id)?.valor || "";
    return { fichas, fila, gemini: m("gemini"), git: m("git") };
  } catch (e) {
    return vazia;
  }
}

/* ---------- Gemini ---------- */

async function pedirGemini(modelo, corpo, ms) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": chaveLocal("gemini") },
      body: JSON.stringify(corpo),
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) return data;
    const texto = data.error?.message || `Gemini respondeu ${res.status}`;
    const err = new Error(/api key/i.test(texto) || res.status === 401 || res.status === 403
      ? "A chave Gemini foi recusada. Troca-a nas Definições." : texto);
    err.parar = /chave Gemini/.test(err.message);
    throw err;
  } catch (e) {
    if (e.name === "AbortError") {
      // O pedido pode ter sido cobrado; não o repetir sozinho noutro modelo.
      const err = new Error("O Gemini demorou demasiado. Carrega em repetir.");
      err.parar = true;
      throw err;
    }
    throw e;
  } finally {
    clearTimeout(t);
  }
}

const parteImagem = async (blob) => ({ inlineData: { mimeType: "image/jpeg", data: await blobParaB64(blob) } });

async function comModelos(modelos, corpo, ms, tratar) {
  let ultimo = new Error("O Gemini não respondeu.");
  for (const modelo of modelos) {
    try {
      const data = await pedirGemini(modelo, corpo, ms);
      return await tratar(data, modelo, usdDeUso(modelo, data.usageMetadata || {}));
    } catch (e) {
      ultimo = e;
      if (e.parar) break;
    }
  }
  throw ultimo;
}

async function analisarGemini(blob, aoGastar) {
  const corpo = {
    contents: [{ role: "user", parts: [{ text: PROMPT_GEMINI }, await parteImagem(await paraJpeg(blob, 1600, 0.88))] }],
    generationConfig: { temperature: 0.2, responseMimeType: "application/json", responseSchema: ESQUEMA_GEMINI },
  };
  return comModelos(MODELOS_GEMINI, corpo, 60000, async (data, modelo, usd) => {
    aoGastar(usd, false);
    const texto = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("").trim();
    return normalizarAnalise(parseJsonSolto(texto));
  });
}

async function imagemDoSite(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Não encontrei ${url} no site.`);
  return paraJpeg(await res.blob(), 1600, 0.88);
}

async function gerarFotoCena(blob, { corrigirDefeitos, pedido, fotoAtual } = {}, aoGastar) {
  const parts = [
    { text: promptCena({ corrigirDefeitos, pedido, temFotoAtual: Boolean(fotoAtual) }) },
    await parteImagem(await paraJpeg(blob, 1600, 0.88)),
    await parteImagem(await imagemDoSite("fundo.jpg")),
    await parteImagem(await imagemDoSite("exemplo.jpg")),
  ];
  if (fotoAtual) parts.push(await parteImagem(await paraJpeg(fotoAtual, 1600, 0.88)));
  const corpo = {
    contents: [{ role: "user", parts }],
    generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: "3:4" } },
  };
  return comModelos(MODELOS_GEMINI_IMAGEM, corpo, 150000, async (data, modelo, usd) => {
    const inline = (data.candidates?.[0]?.content?.parts || []).map((p) => p.inlineData).find((i) => i?.data);
    aoGastar(usd, Boolean(inline));
    if (!inline) {
      const err = new Error("O Gemini respondeu sem fotografia. Carrega em repetir.");
      err.parar = true;
      throw err;
    }
    return pngParaJpeg(b64ParaBlob(inline.data));
  });
}

if (typeof module !== "undefined") {
  module.exports = { docDeFichaAntiga, montarTextos, tituloDe, descricaoDe, coresDe, categoriaDe, camposVinted, textoDoc, shaGit, igual, canonico, copia };
}
