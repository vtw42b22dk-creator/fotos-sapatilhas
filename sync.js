/* Sincronização: os anúncios vivem no ramo "dados" do GitHub, iguais em todos os aparelhos.
   docs/<id>.json   um ficheiro por anúncio (apagar = marcar "apagado", nunca adivinhar)
   fotos/<sha>.jpg  cada foto uma só vez, com o nome igual ao conteúdo */

const REPO = "vtw42b22dk-creator/fotos-sapatilhas";
const RAMO = "dados";

function fundirListas(base, a, b) {
  const tirados = new Set(base.filter((x) => !a.some((y) => igual(x, y)) || !b.some((y) => igual(x, y))).map(canonico));
  const out = a.filter((x) => !tirados.has(canonico(x)));
  b.forEach((x) => { if (!tirados.has(canonico(x)) && !out.some((y) => igual(x, y))) out.push(x); });
  return out;
}

/** Junta campo a campo: editar o preço no PC e o título no telemóvel mantém as duas coisas. */
function fundir(base, local, remoto) {
  if (!local) return copia(remoto);
  const b = base || {};
  const out = {};
  for (const k of new Set([...Object.keys(b), ...Object.keys(local), ...Object.keys(remoto)])) {
    let v;
    if (k === "atualizado") v = [local[k], remoto[k]].filter(Boolean).sort().pop();
    else if (igual(local[k], b[k])) v = remoto[k];
    else if (igual(remoto[k], b[k])) v = local[k];
    else if (Array.isArray(local[k]) && Array.isArray(remoto[k])) v = fundirListas(b[k] || [], local[k], remoto[k]);
    else if (k === "pedidoPc" && remoto[k]?.tomado) v = remoto[k];
    else v = local[k];
    if (v !== undefined) out[k] = copia(v);
  }
  return out;
}

const fotosDoDoc = (d) => [...new Set([d.foto, d.fotoAnterior, d.original, ...(d.extras || [])].filter(Boolean))];

const Sync = {
  docs: new Map(),
  estado: { tipo: "inicio", texto: "A ligar...", quando: 0, porEnviar: 0 },
  aoMudar: () => {},
  aoEstado: () => {},
  _commit: "",
  _arvore: "",
  _fotos: new Set(),
  _etag: "",
  _pausaAte: 0,
  _aCorrer: null,
  _outraVez: false,
  _canal: typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("martim-fotos") : null,

  async iniciar() {
    for (const rec of await dbTodos("docs")) if (rec.doc) this.docs.set(rec.id, rec);
    if (this._canal) {
      this._canal.onmessage = async (e) => {
        const rec = await dbLer("docs", e.data).catch(() => null);
        if (rec?.doc) { this.docs.set(rec.id, rec); this.aoMudar([rec.id]); }
      };
    }
  },

  doc(id) { return this.docs.get(id)?.doc || null; },

  _aplicar(recs) {
    if (!recs.length) return;
    recs.forEach((r) => { this.docs.set(r.id, r); this._canal?.postMessage(r.id); });
    this.aoMudar(recs.map((r) => r.id));
  },

  /** Única porta de escrita da app: grava logo neste aparelho e envia a seguir. */
  async mudar(id, alteracao) {
    const rec = await mudarRec(id, (r) => {
      const atual = r.doc || { id };
      const patch = typeof alteracao === "function" ? alteracao(copia(atual)) : alteracao;
      r.doc = { ...atual, ...copia(patch), atualizado: agoraIso() };
    });
    this._aplicar([rec]);
    this.daquiAPouco();
    return rec.doc;
  },

  daquiAPouco(ms = 900) {
    clearTimeout(this._relogio);
    this._relogio = setTimeout(() => this.agora(), ms);
  },

  pendentes() { return [...this.docs.values()].filter((r) => !igual(r.doc, r.base)); },

  _dizer(tipo, texto) {
    this.estado = { tipo, texto, quando: tipo === "ok" ? Date.now() : this.estado.quando, porEnviar: this.pendentes().length };
    this.aoEstado(this.estado);
  },

  async _api(caminho, opts = {}) {
    const token = chaveLocal("git");
    const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(opts.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (opts.corpo) headers["Content-Type"] = "application/json";
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), opts.corpo ? 90000 : 25000);
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/${caminho}`, {
        method: opts.method || (opts.corpo ? "POST" : "GET"),
        headers,
        body: opts.corpo ? JSON.stringify(opts.corpo) : undefined,
        cache: "no-store",
        signal: ctrl.signal,
      });
      if (r.status === 304) return { status: 304 };
      const j = await r.json().catch(() => ({}));
      if (r.ok) return { status: r.status, j, etag: r.headers.get("etag") || "" };
      const err = new Error(j.message || `GitHub ${r.status}`);
      err.status = r.status;
      if (r.status === 429 || (r.status === 403 && (/rate limit/i.test(err.message) || r.headers.get("retry-after")))) {
        err.limite = true;
        const espera = Number(r.headers.get("retry-after")) * 1000
          || Number(r.headers.get("x-ratelimit-reset")) * 1000 - Date.now() || 60000;
        this._pausaAte = Date.now() + Math.min(Math.max(espera, 15000), 3600000);
      }
      throw err;
    } finally {
      clearTimeout(t);
    }
  },

  async _bruto(commit, caminho, sha) {
    try {
      const r = await fetch(`https://raw.githubusercontent.com/${REPO}/${commit}/${caminho}`);
      if (r.ok) return new Uint8Array(await r.arrayBuffer());
    } catch (e) {}
    const { j } = await this._api(`git/blobs/${sha}`);
    const bin = atob(String(j.content || "").replace(/\s/g, ""));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  },

  /** Foto deste aparelho ou, se ainda não a tiver, do GitHub. */
  async foto(sha) {
    if (!sha) return null;
    let bytes = (await dbLer("fotos", sha).catch(() => null))?.bytes;
    if (!bytes) {
      bytes = await this._bruto(this._commit || RAMO, `fotos/${sha}.jpg`, sha);
      if (await shaGit(bytes) !== sha) throw new Error("A foto chegou estragada.");
      await dbGravar("fotos", { id: sha, bytes }).catch(() => {});
    }
    return new Blob([bytes], { type: "image/jpeg" });
  },

  agora() {
    if (this._aCorrer) { this._outraVez = true; return this._aCorrer; }
    const correr = async () => {
      do {
        this._outraVez = false;
        await this._ciclo();
      } while (this._outraVez && Date.now() > this._pausaAte);
    };
    const protegido = navigator.locks ? () => navigator.locks.request("martim-sync", correr) : correr;
    this._aCorrer = protegido().finally(() => { this._aCorrer = null; });
    return this._aCorrer;
  },

  async _ciclo() {
    if (Date.now() < this._pausaAte) return;
    try {
      for (let vez = 0; ; vez += 1) {
        await this._receber();
        this.recebeu = true;
        const porEnviar = this.pendentes();
        if (!porEnviar.length) break;
        if (!chaveLocal("git")) {
          this._dizer("sem_token", `${porEnviar.length} por enviar: falta o token GitHub neste aparelho`);
          return;
        }
        this._dizer("a_enviar", `A enviar ${porEnviar.length} ${porEnviar.length === 1 ? "alteração" : "alterações"}...`);
        if (await this._enviar(porEnviar)) break;
        if (vez >= 6) throw new Error("O GitHub está ocupado.");
        await new Promise((r) => setTimeout(r, 200 + Math.random() * 500 * (vez + 1)));
      }
      this._dizer(chaveLocal("git") ? "ok" : "leitura", chaveLocal("git") ? "Tudo igual nos aparelhos" : "Só a ver: falta o token GitHub");
    } catch (e) {
      if (e.status === 401) this._dizer("token_mau", "O GitHub recusou o token. Troca-o nas Definições");
      else if (e.limite) this._dizer("espera", "O GitHub pediu uma pausa. Continua sozinho daqui a pouco");
      else if (e.status === 403 || (e.status === 404 && chaveLocal("git"))) this._dizer("token_mau", "O token GitHub não tem permissão para gravar");
      else if (!navigator.onLine || e.name === "TypeError" || e.name === "AbortError") this._dizer("offline", "Sem ligação. Está guardado neste aparelho");
      else this._dizer("erro", `Sincronização: ${e.message}`);
    }
  },

  async _receber() {
    const ref = await this._api(`git/ref/heads/${RAMO}`, this._etag ? { headers: { "If-None-Match": this._etag } } : {});
    if (ref.status === 304) return;
    const commit = ref.j.object.sha;
    if (commit !== this._commit) {
      const { j } = await this._api(`git/trees/${commit}?recursive=1`);
      if (j.truncated) throw new Error("Há demasiados ficheiros no GitHub.");
      const mudados = [];
      const fotos = new Set();
      for (const f of j.tree) {
        const doc = f.path.match(/^docs\/(.+)\.json$/);
        const foto = f.path.match(/^fotos\/([0-9a-f]{40})\.jpg$/);
        if (foto) fotos.add(foto[1]);
        if (doc && this.docs.get(doc[1])?.remoto !== f.sha) mudados.push({ id: doc[1], path: f.path, sha: f.sha });
      }
      const recebidos = [];
      for (let i = 0; i < mudados.length; i += 6) {
        recebidos.push(...await Promise.all(mudados.slice(i, i + 6).map(async (m) => {
          const remoto = JSON.parse(new TextDecoder().decode(await this._bruto(commit, m.path, m.sha)));
          return mudarRec(m.id, (rec) => {
            rec.doc = fundir(rec.base, rec.doc, remoto);
            rec.base = remoto;
            rec.remoto = m.sha;
          });
        })));
      }
      this._commit = commit;
      this._arvore = j.sha;
      this._fotos = fotos;
      this._aplicar(recebidos);
    }
    this._etag = ref.etag;
  },

  /** Um único commit com tudo; devolve false se outro aparelho gravou primeiro. */
  async _enviar(recs) {
    const itens = [];
    const enviados = [];
    const novas = new Set();
    for (const rec of recs) {
      const doc = copia(rec.doc);
      fotosDoDoc(doc).forEach((s) => { if (!this._fotos.has(s)) novas.add(s); });
      const texto = textoDoc(doc);
      itens.push({ path: `docs/${rec.id}.json`, mode: "100644", type: "blob", content: texto });
      enviados.push({ id: rec.id, doc, sha: await shaGit(new TextEncoder().encode(texto)) });
    }
    const lista = [...novas];
    for (let i = 0; i < lista.length; i += 3) {
      await Promise.all(lista.slice(i, i + 3).map(async (sha) => {
        const f = await dbLer("fotos", sha);
        if (!f) throw new Error("Falta uma foto neste aparelho.");
        await this._api("git/blobs", { corpo: { content: bytesParaB64(f.bytes), encoding: "base64" } });
      }));
      this._dizer("a_enviar", `A enviar fotos: ${Math.min(i + 3, lista.length)} de ${lista.length}`);
    }
    lista.forEach((sha) => itens.push({ path: `fotos/${sha}.jpg`, mode: "100644", type: "blob", sha }));

    const arvore = (await this._api("git/trees", { corpo: { base_tree: this._arvore, tree: itens } })).j;
    const commit = (await this._api("git/commits", {
      corpo: { message: enviados.length === 1 ? `Anúncio ${enviados[0].id}` : `${enviados.length} anúncios`, tree: arvore.sha, parents: [this._commit] },
    })).j;
    try {
      await this._api(`git/refs/heads/${RAMO}`, { method: "PATCH", corpo: { sha: commit.sha, force: false } });
    } catch (e) {
      if (e.status === 409 || e.status === 422) { this._etag = ""; return false; }
      throw e;
    }
    this._commit = commit.sha;
    this._arvore = arvore.sha;
    this._etag = "";
    lista.forEach((s) => this._fotos.add(s));
    const recsNovos = [];
    for (const e of enviados) {
      recsNovos.push(await mudarRec(e.id, (rec) => { rec.base = e.doc; rec.remoto = e.sha; }));
    }
    this._aplicar(recsNovos);
    if (this.pendentes().length) this._outraVez = true;
    return true;
  },
};

if (typeof module !== "undefined") module.exports = { fundir, fundirListas };
