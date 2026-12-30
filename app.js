/* Ecrã: lista, novo anúncio, detalhe, IA e envio para a Vinted. */

const VERSAO = 33;
const EXTENSAO_MINIMA = "2.26.0";
const $ = (id) => document.getElementById(id);
const telemovel = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

const ESTADOS = { rever: "Para rever", pronta: "Prontas", vinted: "Na Vinted", vendida: "Vendidas" };
const ESTADO_UM = { rever: "Para rever", pronta: "Pronta", vinted: "Na Vinted", vendida: "Vendida" };
const CONDICOES = ["Novo com etiquetas", "Novo sem etiquetas", "Muito bom", "Bom", "Satisfatório"];
const CORES = ["Preto", "Branco", "Cinzento", "Azul", "Verde", "Vermelho", "Laranja", "Amarelo", "Rosa", "Roxo", "Bege", "Creme", "Castanho", "Caqui", "Prateado", "Dourado"];
const CATEGORIAS = ["Homem > Calçado > Sapatilhas", "Mulher > Calçado > Sapatilhas"];

let filtro = "todos";
let aberto = "";
let verOriginal = false;
let bot = { ok: false, versao: "" };
let rascunho = { fotos: [], principal: 0, tamanho: "", preco: "", custo: "" };
let partida = "";
const emCurso = new Set();
const urls = new Map();

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const euros = (n) => `${Number(n || 0).toFixed(2).replace(".", ",")} €`;
const dataCurta = (iso) => (iso ? new Date(iso).toLocaleDateString("pt-PT", { day: "numeric", month: "short" }) : "");
const nomeDe = (d) => [d.marca, d.modelo_provavel].filter(Boolean).join(" ") || (d.ia?.estado === "a_correr" ? "A ler a foto..." : "Sem nome");

/* ---------- avisos ---------- */

const elAviso = $("aviso");
let relogioAviso;
/** Com um diálogo aberto só o que está lá dentro fica por cima e clicável: o aviso muda-se para lá. */
function arrumarAviso() {
  const abertos = ["d-definicoes", "d-pedido", "d-detalhe", "d-novo"].map($).filter((d) => d.open);
  (abertos[0] || document.body).append(elAviso);
}
document.querySelectorAll("dialog").forEach((d) => d.addEventListener("close", arrumarAviso));

function avisar(texto, { erro = false, botao = "", aoClicar = null, ms = 5000 } = {}) {
  const el = elAviso;
  const b = el.querySelector("button");
  arrumarAviso();
  el.querySelector("span").textContent = texto;
  el.classList.toggle("erro", erro);
  b.hidden = !botao;
  b.textContent = botao;
  b.onclick = () => { el.hidden = true; aoClicar?.(); };
  el.hidden = false;
  clearTimeout(relogioAviso);
  relogioAviso = setTimeout(() => { el.hidden = true; }, erro ? 9000 : ms);
}
const falhou = (e) => avisar(e?.message || String(e), { erro: true });

/* ---------- fotos no ecrã ---------- */

function urlFoto(sha) {
  if (!urls.has(sha)) {
    urls.set(sha, Sync.foto(sha).then((b) => URL.createObjectURL(b)).catch((e) => { urls.delete(sha); throw e; }));
  }
  return urls.get(sha);
}

function hidratar(raiz) {
  raiz.querySelectorAll("img[data-sha]").forEach((img) => {
    const sha = img.dataset.sha;
    if (img.dataset.posta === sha) return;
    urlFoto(sha).then((u) => {
      if (img.dataset.sha !== sha) return;
      img.src = u;
      img.dataset.posta = sha;
    }).catch(() => { img.alt = "Foto por carregar"; });
  });
}

const imagem = (sha, alt = "") => (sha ? `<img data-sha="${sha}" alt="${esc(alt)}">` : `<div class="sem-foto">Sem foto</div>`);
const fotosVinted = (d) => [d.foto || d.original, ...(d.extras || [])].filter(Boolean);

/* ---------- lista ---------- */

const anuncios = () => [...Sync.docs.values()].map((r) => r.doc).filter((d) => d?.tipo === "anuncio");
const vivos = () => anuncios().filter((d) => !d.apagado);

function gastoIA() {
  const hoje = agoraIso().slice(0, 10);
  let total = 0;
  let dia = 0;
  for (const { doc } of Sync.docs.values()) {
    if (doc?.tipo !== "gastos") continue;
    total += doc.usd || 0;
    dia += doc.dias?.[hoje] || 0;
  }
  return { total: total * USD_EUR, dia: dia * USD_EUR };
}

function pintarResumo() {
  const v = vivos();
  const vendidas = v.filter((d) => d.estado === "vendida");
  const lucro = vendidas.reduce((s, d) => s + (numeroDe(d.vendido_por) || numeroDe(d.preco)) - numeroDe(d.custo), 0);
  const porVender = v.filter((d) => d.estado !== "vendida").reduce((s, d) => s + numeroDe(d.preco), 0);
  const ia = gastoIA();
  $("numeros").innerHTML = [
    [v.length - vendidas.length, "por vender"],
    [euros(porVender), "valor por vender"],
    [euros(lucro), `lucro em ${vendidas.length} ${vendidas.length === 1 ? "venda" : "vendas"}`],
    [euros(ia.total), `gasto em IA, hoje ${euros(ia.dia)}`],
  ].map(([n, t]) => `<div><b>${n}</b><span>${t}</span></div>`).join("");

  const conta = (e) => v.filter((d) => d.estado === e).length;
  const apagados = anuncios().length - v.length;
  const abas = [["todos", "Todos", v.length], ...Object.entries(ESTADOS).map(([k, t]) => [k, t, conta(k)])];
  if (apagados) abas.push(["apagados", "Apagados", apagados]);
  else if (filtro === "apagados") filtro = "todos";
  $("abas").innerHTML = abas.map(([k, t, n]) => `<button type="button" class="aba" data-aba="${k}" aria-pressed="${k === filtro}">${t} <i>${n}</i></button>`).join("");
}

function estadoIA(d) {
  if (d.ia?.estado === "a_correr") return `<span class="etiqueta corre">A gerar a foto...</span>`;
  if (d.ia?.estado === "erro" || d.ia?.estado === "interrompido") return `<span class="etiqueta mal">Foto por acabar</span>`;
  return "";
}

function pintarLista() {
  const q = $("procura").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const ordem = $("ordem").value;
  const lista = (filtro === "apagados" ? anuncios().filter((d) => d.apagado) : vivos())
    .filter((d) => filtro === "todos" || filtro === "apagados" || d.estado === filtro)
    .filter((d) => {
      const t = `${tituloDe(d)} ${d.cor_pt || ""} ${d.tamanho || ""}`.toLowerCase();
      return q.every((p) => t.includes(p));
    })
    .sort((a, b) => {
      const recente = String(b.criado).localeCompare(String(a.criado));
      if (ordem === "tamanho") return numeroDe(a.tamanho) - numeroDe(b.tamanho) || recente;
      if (ordem === "preco") return numeroDe(b.preco) - numeroDe(a.preco) || recente;
      return recente;
    });
  const el = $("lista");
  if (!lista.length) {
    el.replaceChildren();
    const texto = q.length ? "Nada com essa procura." : filtro === "todos"
      ? (Sync.recebeu ? "Ainda não tens anúncios. Carrega em Novo anúncio para começar." : "A buscar os teus anúncios...")
      : "Nenhum anúncio aqui.";
    el.innerHTML = `<p class="vazio">${texto}</p>`;
    return;
  }
  el.querySelector(".vazio")?.remove();
  const existentes = new Map([...el.children].map((c) => [c.dataset.id, c]));
  lista.forEach((d, i) => {
    const html = `${imagem(d.foto || d.original, tituloDe(d))}
      <div class="cartao-texto"><strong>${esc(nomeDe(d))}</strong>
      <span>${[d.tamanho && `Tam. ${esc(d.tamanho)}`, numeroDe(d.preco) ? euros(numeroDe(d.preco)) : "", dataCurta(d.criado)].filter(Boolean).join(" · ")}</span>
      <div class="etiquetas"><span class="etiqueta ${d.estado}">${ESTADO_UM[d.estado] || ""}</span>${estadoIA(d)}</div></div>`;
    let c = existentes.get(d.id);
    if (!c) {
      c = document.createElement("button");
      c.type = "button";
      c.className = "cartao";
      c.dataset.id = d.id;
      c.dataset.acao = "abrir";
    }
    existentes.delete(d.id);
    if (c._html !== html) { c.innerHTML = html; c._html = html; }
    if (el.children[i] !== c) el.insertBefore(c, el.children[i] || null);
  });
  existentes.forEach((c) => c.remove());
  hidratar(el);
}

/* ---------- detalhe ---------- */

const campo = (nome, rotulo, extra = "") => `<label>${rotulo}<input class="texto" data-campo="${nome}" autocomplete="off" ${extra}></label>`;
const escolha = (nome, rotulo, opcoes) => `<label>${rotulo}<select class="texto" data-campo="${nome}">${opcoes.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("")}</select></label>`;

function abrirDetalhe(id) {
  if (!Sync.doc(id)) return;
  aberto = id;
  verOriginal = false;
  $("d-detalhe").innerHTML = `
    <header><h2 data-parte="nome"></h2><button type="button" class="fechar" data-acao="fechar" aria-label="Fechar">×</button></header>
    <div class="detalhe-corpo">
      <section class="detalhe-fotos"><div data-parte="foto"></div><div data-parte="fotobotoes"></div><div data-parte="extras"></div></section>
      <section class="detalhe-dados">
        <div data-parte="ia"></div>
        <div data-parte="vinted"></div>
        <div class="campos">
          <label class="toda">Título<input class="texto" data-campo="titulo" autocomplete="off"></label>
          <label class="toda">Descrição<textarea class="texto" rows="5" data-campo="descricao"></textarea></label>
        </div>
        <div class="linha-botoes">
          <button type="button" class="btn ghost pequeno" data-acao="copiar" data-que="titulo">Copiar título</button>
          <button type="button" class="btn ghost pequeno" data-acao="copiar" data-que="descricao">Copiar descrição</button>
          <button type="button" class="btn ghost pequeno" data-acao="fotos">${telemovel ? "Partilhar fotos" : "Descarregar fotos"}</button>
          <span data-parte="auto"></span>
        </div>
        <h3>Ficha</h3>
        <div class="campos">
          ${campo("marca", "Marca")}${campo("modelo_provavel", "Modelo")}
          ${campo("tamanho", "Tamanho", 'inputmode="decimal"')}${escolha("condicao", "Estado do par", CONDICOES.map((c) => [c, c]))}
          ${campo("cor_en", "Cor no título (inglês)")}${campo("cor_pt", "Cor na descrição")}
          ${campo("sola_pt", "Cor da sola")}${escolha("categoria", "Categoria na Vinted", CATEGORIAS.map((c) => [c, c.split(" > ")[0]]).concat([["Calçado > Sapatilhas", "Sem género"]]))}
        </div>
        <p class="rotulo">Cores na Vinted (até 2)</p>
        <div class="cores" data-parte="cores"></div>
        <h3>Dinheiro</h3>
        <div class="campos tres">
          ${campo("preco", "Preço (€)", 'inputmode="decimal"')}${campo("custo", "Custou-te (€)", 'inputmode="decimal"')}${campo("vendido_por", "Vendido por (€)", 'inputmode="decimal"')}
        </div>
        <p class="nota" data-parte="lucro"></p>
        <h3>Em que ponto está</h3>
        <div class="linha-botoes" data-parte="estado"></div>
        <div data-parte="defeitos"></div>
        <div class="linha-botoes fim"><button type="button" class="btn perigo" data-acao="apagar" data-parte="apagar"></button></div>
      </section>
    </div>`;
  atualizarDetalhe();
  if (!$("d-detalhe").open) $("d-detalhe").showModal();
  arrumarAviso();
  $("d-detalhe").scrollTop = 0;
  if (location.hash !== `#a=${encodeURIComponent(id)}`) history.pushState({ a: id }, "", `#a=${encodeURIComponent(id)}`);
}

function parte(nome, html) {
  const el = $("d-detalhe").querySelector(`[data-parte="${nome}"]`);
  if (el && el._html !== html) { el.innerHTML = html; el._html = html; }
}

function painelIA(d) {
  if (d.ia?.estado === "a_correr") {
    const velho = Date.now() - Date.parse(d.ia.quando) > 8 * 60000;
    if (!velho) return `<div class="painel corre"><b>A gerar a foto</b><p>Demora cerca de um minuto. ${d.ia.dev === chaveLocal("dev") ? "Deixa o site aberto neste aparelho." : "Está a ser feita no outro aparelho."}</p></div>`;
  }
  if (["erro", "interrompido", "a_correr"].includes(d.ia?.estado)) {
    return `<div class="painel mal"><b>A foto não ficou pronta</b><p>${esc(d.ia.erro || "O site foi fechado a meio.")}</p>
      <button type="button" class="btn" data-acao="continuar">Tentar outra vez (cerca de 0,06 €)</button></div>`;
  }
  if (d.estado === "rever" && d.motivos?.length) {
    return `<div class="painel rever"><b>Confirma antes de publicar</b><p>${d.motivos.map(esc).join(" ")}</p>
      <button type="button" class="btn" data-acao="estado" data-estado="pronta">Está tudo certo</button></div>`;
  }
  return "";
}

function painelVinted(d) {
  if (d.apagado) return "";
  const r = d.vintedRes;
  const p = d.pedidoPc;
  const recente = p && Date.now() - Date.parse(p.quando) < 30 * 60000;
  let nota = bot.ok ? "Abre a página nova da Vinted e preenche tudo. Publicar és tu que publicas."
    : "Abre no Chrome do PC, que tem a extensão. O site tem de estar aberto lá.";
  if (recente && !p.tomado) nota = "Pedido enviado. À espera do Chrome do PC com este site aberto.";
  else if (recente && (!r || r.quando < p.quando)) nota = "O PC recebeu e está a preencher a Vinted.";
  else if (r?.ok && !r.faltam?.length && !r.erro) nota = `Preenchido na Vinted às ${new Date(r.quando).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" })}. Falta clicares em publicar.`;
  else if (r) nota = r.faltam?.length ? `Ficou por preencher na Vinted: ${r.faltam.join(", ")}.` : `Não ficou completo: ${r.erro}`;
  const mal = r && (!r.ok || r.faltam?.length) && !(recente && !p.tomado);
  return `<div class="painel vinted${mal ? " mal" : ""}">
    <button type="button" class="btn principal grande" data-acao="vinted">${bot.ok ? "Meter na Vinted" : "Meter na Vinted pelo PC"}</button>
    <p>${esc(nota)}</p>
    ${r?.ok && d.estado !== "vinted" && d.estado !== "vendida" ? `<button type="button" class="btn pequeno" data-acao="estado" data-estado="vinted">Já publiquei</button>` : ""}</div>`;
}

function atualizarDetalhe() {
  const d = aberto && Sync.doc(aberto);
  if (!d) return;
  const el = $("d-detalhe");
  parte("nome", esc(nomeDe(d)));
  const mostra = verOriginal ? d.original : d.foto || d.original;
  parte("foto", `<div class="foto-grande">${imagem(mostra, tituloDe(d))}${verOriginal || !d.foto ? `<span class="etiqueta">Foto original</span>` : ""}</div>`);
  const ocupado = d.ia?.estado === "a_correr" && Date.now() - Date.parse(d.ia.quando) < 8 * 60000;
  parte("fotobotoes", `<div class="linha-botoes">
    ${d.foto && d.original ? `<button type="button" class="btn ghost pequeno" data-acao="comparar">${verOriginal ? "Ver a tratada" : "Ver a original"}</button>` : ""}
    ${d.original && !ocupado ? `<button type="button" class="btn pequeno" data-acao="pedir-foto">Refazer a foto</button>` : ""}
    ${d.fotoAnterior ? `<button type="button" class="btn ghost pequeno" data-acao="anterior">Trocar pela anterior</button>` : ""}</div>`);
  parte("extras", `<p class="rotulo">Outras fotos do anúncio</p><div class="grelha">${(d.extras || []).map((s, i) => `<figure>${imagem(s, `Foto ${i + 2}`)}
      <div><button type="button" data-acao="extra-antes" data-i="${i}" aria-label="Passar para antes" ${i ? "" : "disabled"}>‹</button>
      <button type="button" data-acao="extra-tirar" data-i="${i}" aria-label="Tirar esta foto">×</button>
      <button type="button" data-acao="extra-depois" data-i="${i}" aria-label="Passar para depois" ${i < d.extras.length - 1 ? "" : "disabled"}>›</button></div></figure>`).join("")}
    <label class="juntar ficheiro">Juntar fotos<input type="file" accept="image/*" multiple data-fotos="extras"></label></div>`);
  parte("ia", painelIA(d));
  parte("vinted", painelVinted(d));
  parte("auto", d.titulo || d.descricao ? `<button type="button" class="btn ghost pequeno" data-acao="texto-auto">Repor texto automático</button>` : "");
  const valores = { ...d, titulo: tituloDe(d), descricao: descricaoDe(d), categoria: categoriaDe(d), condicao: d.condicao || "Muito bom" };
  el.querySelectorAll("[data-campo]").forEach((i) => {
    // Nunca mexer no campo onde se está a escrever.
    if (i === document.activeElement && i.tagName !== "SELECT") return;
    const v = String(valores[i.dataset.campo] ?? "");
    if (i.value !== v) i.value = v;
  });
  const cores = coresDe(d).split(", ").filter(Boolean);
  parte("cores", CORES.map((c) => `<button type="button" data-acao="cor" data-cor="${c}" aria-pressed="${cores.includes(c)}">${c}</button>`).join(""));
  const custo = numeroDe(d.custo);
  const venda = numeroDe(d.vendido_por) || numeroDe(d.preco);
  parte("lucro", venda && custo ? `${d.estado === "vendida" ? "Lucro" : "Lucro previsto"}: ${euros(venda - custo)}` : "");
  parte("estado", Object.entries(ESTADO_UM).map(([k, t]) => `<button type="button" class="btn ghost pequeno" data-acao="estado" data-estado="${k}" aria-pressed="${d.estado === k}">${t}</button>`).join(""));
  parte("defeitos", d.defeitos?.length ? `<h3>Defeitos vistos na foto</h3><ul class="defeitos">${d.defeitos.map((x) => `<li><b>${esc(x.zona)}</b> ${esc(x.descricao || x.tipo)}</li>`).join("")}</ul>` : "");
  parte("apagar", d.apagado ? "Recuperar anúncio" : "Apagar anúncio");
  hidratar(el);
}

function repintar() {
  pintarResumo();
  pintarLista();
  if (aberto) atualizarDetalhe();
}
let quadro = 0;
const pedirPintura = () => { if (!quadro) quadro = setTimeout(() => { quadro = 0; repintar(); }, 60); };

/* ---------- edição ---------- */

const porGravar = new Map();
let relogioGravar;
function gravarCampos() {
  clearTimeout(relogioGravar);
  const lote = [...porGravar];
  porGravar.clear();
  return Promise.all(lote.map(([id, patch]) => Sync.mudar(id, patch))).catch(falhou);
}

$("d-detalhe").addEventListener("input", (e) => {
  const nome = e.target.dataset?.campo;
  const d = Sync.doc(aberto);
  if (!nome || !d) return;
  let v = e.target.value;
  // Texto igual ao automático continua automático e acompanha a ficha.
  if (nome === "titulo" && v.trim() === tituloDe({ ...d, titulo: "" })) v = "";
  if (nome === "descricao" && v.trim() === descricaoDe({ ...d, descricao: "" })) v = "";
  porGravar.set(aberto, { ...(porGravar.get(aberto) || {}), [nome]: v });
  clearTimeout(relogioGravar);
  relogioGravar = setTimeout(gravarCampos, 350);
});
$("d-detalhe").addEventListener("focusout", (e) => {
  if (e.target.dataset?.campo) gravarCampos().then(atualizarDetalhe);
});

/* ---------- novo anúncio ---------- */

const gravarRascunho = () => dbGravar("meta", { id: "rascunho", ...rascunho }).catch(() => {});

async function receberFotos(ficheiros, destino) {
  const fotos = [];
  let falhas = 0;
  for (const f of ficheiros) {
    try { fotos.push(await guardarFoto(await paraJpeg(f, 1600, 0.86))); } catch (e) { falhas += 1; }
  }
  if (falhas) avisar(`${falhas} ${falhas === 1 ? "ficheiro não é uma foto que eu consiga abrir" : "ficheiros não são fotos que eu consiga abrir"}.`, { erro: true });
  if (!fotos.length) return;
  if (destino === "extras" && aberto) {
    await Sync.mudar(aberto, (d) => ({ extras: [...new Set([...(d.extras || []), ...fotos])] }));
    return;
  }
  rascunho.fotos = [...new Set([...rascunho.fotos, ...fotos])].slice(0, 20);
  await gravarRascunho();
  abrirNovo();
}

function pintarNovo() {
  const n = rascunho.fotos.length;
  $("novo-nota").textContent = n
    ? `${n} ${n === 1 ? "foto" : "fotos"}. Toca na que vai para o fundo; as outras entram como estão.`
    : "Tira umas 7 fotos do par, ou escolhe-as todas de uma vez.";
  $("novo-fotos").innerHTML = rascunho.fotos.map((s, i) => `<figure class="${i === rascunho.principal ? "ativa" : ""}">
    <button type="button" class="escolher" data-acao="principal" data-i="${i}" aria-pressed="${i === rascunho.principal}">${imagem(s, `Foto ${i + 1}`)}<span>${i === rascunho.principal ? "Vai para o fundo" : `Foto ${i + 1}`}</span></button>
    <button type="button" class="tirar" data-acao="rascunho-tirar" data-i="${i}" aria-label="Tirar esta foto">×</button></figure>`).join("");
  $("novo-criar").disabled = !n;
  for (const k of ["tamanho", "preco", "custo"]) {
    const el = $(`novo-${k}`);
    if (el !== document.activeElement) el.value = rascunho[k] || "";
  }
  hidratar($("novo-fotos"));
}

function abrirNovo() {
  pintarNovo();
  marcarModo("novo-modo");
  if (!$("d-novo").open) $("d-novo").showModal();
}

const modoAtual = () => (Sync.doc("ajustes")?.modo === "corrigir" ? "corrigir" : "copiar");
function marcarModo(nome) {
  document.querySelectorAll(`input[name="${nome}"]`).forEach((r) => { r.checked = r.value === modoAtual(); });
}
const lerModo = (nome) => document.querySelector(`input[name="${nome}"]:checked`)?.value || "copiar";

async function criarAnuncio() {
  if (!rascunho.fotos.length) return;
  if (!/\d/.test(rascunho.tamanho)) { $("novo-tamanho").focus(); throw new Error("Falta o tamanho do par."); }
  if (!chaveLocal("gemini")) { abrirDefinicoes(); throw new Error("Falta a chave Gemini neste aparelho."); }
  const r = rascunho;
  const modo = lerModo("novo-modo");
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  rascunho = { fotos: [], principal: 0, tamanho: "", preco: "", custo: "" };
  await Sync.mudar(id, {
    tipo: "anuncio", criado: agoraIso(), estado: "rever", modo,
    tamanho: r.tamanho.trim(), preco: r.preco, custo: r.custo,
    original: r.fotos[r.principal], extras: r.fotos.filter((_, i) => i !== r.principal),
  });
  await gravarRascunho();
  if (modo !== modoAtual()) Sync.mudar("ajustes", { tipo: "ajustes", modo });
  $("d-novo").close();
  filtro = "todos";
  repintar();
  avisar("Anúncio criado. A foto fica pronta daqui a cerca de um minuto.");
  tratarIA(id, { analisar: true }).catch(falhou);
}

/* ---------- IA ---------- */

function registarGasto(id) {
  return (usd, foto) => {
    const dev = chaveLocal("dev");
    const hoje = agoraIso().slice(0, 10);
    Sync.mudar(`gastos-${dev}`, (g) => ({
      tipo: "gastos", usd: (g.usd || 0) + usd, fotos: (g.fotos || 0) + (foto ? 1 : 0),
      dias: { ...(g.dias || {}), [hoje]: (g.dias?.[hoje] || 0) + usd },
    })).catch(() => {});
    Sync.mudar(id, (d) => ({ ia_usd: (d.ia_usd || 0) + usd })).catch(() => {});
  };
}

async function tratarIA(id, { analisar = false, pedido = "", usarAtual = false } = {}) {
  if (emCurso.has(id)) return;
  if (!chaveLocal("gemini")) { abrirDefinicoes(); throw new Error("Falta a chave Gemini neste aparelho."); }
  emCurso.add(id);
  let ecra = null;
  try {
    ecra = await navigator.wakeLock?.request("screen").catch(() => null);
    const trabalho = async () => {
      let d = await Sync.mudar(id, { ia: { estado: "a_correr", dev: chaveLocal("dev"), quando: agoraIso(), analisar } });
      const original = await Sync.foto(d.original);
      const gastar = registarGasto(id);
      const [a, f] = await Promise.allSettled([
        analisar ? analisarGemini(original, gastar) : null,
        gerarFotoCena(original, {
          corrigirDefeitos: d.modo === "corrigir", pedido, fotoAtual: usarAtual && d.foto ? await Sync.foto(d.foto) : null,
        }, gastar).then(guardarFoto),
      ]);
      const erros = [a, f].filter((x) => x.status === "rejected").map((x) => x.reason.message);
      await Sync.mudar(id, (atual) => {
        const patch = { ia: erros.length ? { estado: "erro", erro: [...new Set(erros)].join(" "), analisar: a.status === "rejected", quando: agoraIso() } : null };
        if (f.value) { patch.foto = f.value; if (atual.foto) patch.fotoAnterior = atual.foto; }
        if (a.value) {
          for (const k of ["marca", "modelo_provavel", "tipo_en", "cor_en", "cor_pt", "sola_pt", "leveza", "estado_geral"]) if (!atual[k]) patch[k] = a.value[k];
          patch.defeitos = a.value.defeitos;
          patch.confianca = a.value.confianca;
          patch.motivos = precisaRevisao(a.value, true, []);
          if (atual.estado === "rever" && !patch.motivos.length && f.value) patch.estado = "pronta";
        } else if (f.value && atual.estado === "rever" && !erros.length && !atual.motivos?.length) patch.estado = "pronta";
        return patch;
      });
      if (erros.length) throw new Error(erros[0]);
    };
    await (navigator.locks ? navigator.locks.request(`ia-${id}`, trabalho) : trabalho());
    avisar(`${nomeDe(Sync.doc(id))}: foto pronta.`, { botao: aberto === id ? "" : "Ver", aoClicar: () => abrirDetalhe(id) });
  } catch (e) {
    if (Sync.doc(id)?.ia?.estado === "a_correr") await Sync.mudar(id, (d) => ({ ia: { ...d.ia, estado: "erro", erro: e.message } }));
    throw e;
  } finally {
    emCurso.delete(id);
    ecra?.release().catch(() => {});
  }
}

/** Um trabalho deixado a meio neste aparelho fica à espera de um toque: repetir custa dinheiro. */
async function marcarInterrompidos() {
  const presos = navigator.locks ? (await navigator.locks.query()).held.map((l) => l.name) : [];
  for (const d of vivos()) {
    if (d.ia?.estado === "a_correr" && d.ia.dev === chaveLocal("dev") && !emCurso.has(d.id) && !presos.includes(`ia-${d.id}`)) {
      await Sync.mudar(d.id, { ia: { ...d.ia, estado: "interrompido" } });
    }
  }
}

function abrirPedido() {
  const d = Sync.doc(aberto);
  partida = d.original;
  $("pedido").value = "";
  document.querySelectorAll('input[name="pedido-modo"]').forEach((r) => { r.checked = r.value === (d.modo || modoAtual()); });
  pintarPedido();
  $("d-pedido").showModal();
}

function pintarPedido() {
  const d = Sync.doc(aberto);
  const el = $("pedido-fotos");
  el.innerHTML = [d.original, ...(d.extras || [])].filter(Boolean).map((s, i) => `<figure class="${s === partida ? "ativa" : ""}"><button type="button" class="escolher" data-acao="partida" data-foto="${s}" aria-pressed="${s === partida}">${imagem(s, `Foto ${i + 1}`)}</button></figure>`).join("");
  hidratar(el);
}

async function refazer() {
  const id = aberto;
  const pedido = $("pedido").value.trim();
  const modo = lerModo("pedido-modo");
  const mudou = partida !== Sync.doc(id).original;
  await Sync.mudar(id, (d) => ({
    modo,
    ...(mudou ? { original: partida, extras: d.extras.map((s) => (s === partida ? d.original : s)) } : {}),
  }));
  $("d-pedido").close();
  verOriginal = false;
  await tratarIA(id, { pedido, usarAtual: Boolean(pedido) && !mudou });
}

/* ---------- Vinted ---------- */

const esperas = new Map();
window.addEventListener("message", (e) => {
  if (e.source !== window || e.origin !== location.origin || e.data?.source === "fotos-sapatilhas") return;
  const m = e.data || {};
  if (m.reqId && esperas.has(m.reqId)) {
    const { ok, falha } = esperas.get(m.reqId);
    esperas.delete(m.reqId);
    if (m.ok === false) falha(new Error(m.error === "recarregar-pagina" ? "A extensão foi atualizada. Recarrega esta página e tenta outra vez." : m.error || "O bot recusou."));
    else ok(m);
  }
  if (m.type === "FOTOS_SAPATILHAS_RESULTADO" && Sync.doc(m.resultado?.fichaId)) {
    const { ok, faltam, erro, fotos, fichaId } = m.resultado;
    Sync.mudar(fichaId, { vintedRes: { ok: Boolean(ok), faltam: faltam || [], erro: erro || "", fotos: fotos || 0, quando: agoraIso() } }).catch(falhou);
  }
});

function mensagemBot(tipo, extra = {}, ms = 15000) {
  return new Promise((ok, falha) => {
    const reqId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    esperas.set(reqId, { ok, falha });
    window.postMessage({ source: "fotos-sapatilhas", type: tipo, reqId, ...extra }, location.origin);
    setTimeout(() => { if (esperas.delete(reqId)) falha(new Error("O bot não respondeu.")); }, ms);
  });
}

const versaoMenor = (a, b) => {
  const [x, y] = [a, b].map((v) => String(v || "0").split(".").map(Number));
  for (let i = 0; i < 3; i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
};

async function procurarBot() {
  const antes = JSON.stringify(bot);
  try {
    const r = await mensagemBot("FOTOS_SAPATILHAS_PING", {}, 2500);
    bot = { ok: !versaoMenor(r.versao, EXTENSAO_MINIMA), versao: r.versao || "" , velha: versaoMenor(r.versao, EXTENSAO_MINIMA) };
  } catch (e) {
    bot = { ok: false, versao: "" };
  }
  const selo = $("selo-bot");
  selo.hidden = telemovel && !bot.ok;
  selo.className = `selo ${bot.ok ? "bom" : "mau"}`;
  selo.textContent = bot.ok ? `Extensão ${bot.versao}` : bot.velha ? "Recarrega a extensão" : "Sem extensão neste browser";
  if (antes !== JSON.stringify(bot)) { pedirPintura(); verPedidos(); }
  return bot.ok;
}

let aMeter = false;
async function meterNaVinted(id) {
  await gravarCampos();
  const d = Sync.doc(id);
  if (!d.foto && !confirm("A foto tratada ainda não existe. Queres enviar a original?")) return;
  if (!(await procurarBot())) return pedirAoPc(id);
  await enviarAoBot(id);
}

async function enviarAoBot(id) {
  if (aMeter) throw new Error("Já estou a enviar um anúncio. Espera um momento.");
  aMeter = true;
  try {
    const d = Sync.doc(id);
    const fotos = fotosVinted(d);
    const itemId = `sapatilha-${Date.now()}`;
    for (let i = 0; i < fotos.length; i += 1) {
      avisar(`A passar as fotos ao bot: ${i + 1} de ${fotos.length}`, { ms: 30000 });
      const foto = await blobParaB64(await Sync.foto(fotos[i]));
      await mensagemBot("FOTOS_SAPATILHAS_FOTO", { itemId, index: i, foto }, 30000);
    }
    await Sync.mudar(id, { vintedRes: null });
    await mensagemBot("FOTOS_SAPATILHAS_ANUNCIO", { itemId, fichaId: id, total: fotos.length, campos: camposVinted(d) }, 30000);
    avisar("A Vinted abriu num separador novo e está a ser preenchida.");
  } finally {
    aMeter = false;
  }
}

async function pedirAoPc(id) {
  if (!chaveLocal("git")) { abrirDefinicoes(); throw new Error("Falta o token GitHub neste aparelho para avisar o PC."); }
  await Sync.mudar(id, { pedidoPc: { quando: agoraIso(), de: chaveLocal("dev") }, vintedRes: null });
  await Sync.agora();
  if (Sync.pendentes().some((r) => r.id === id)) throw new Error("O pedido ainda não saiu deste aparelho. Segue assim que houver ligação.");
  avisar(bot.velha ? "A extensão deste Chrome é antiga. Recarrega-a em chrome://extensions." : "Pedido enviado. A Vinted abre no Chrome do PC que tiver este site aberto.", { erro: Boolean(bot.velha) });
}

/** No PC com a extensão: apanha os pedidos do telemóvel, cada um uma única vez. */
async function verPedidos() {
  if (!bot.ok || aMeter) return;
  const d = vivos().find((x) => x.pedidoPc && !x.pedidoPc.tomado && Date.now() - Date.parse(x.pedidoPc.quando) < 30 * 60000);
  if (!d) return;
  const tratar = async (preso) => {
    if (preso === null || Sync.doc(d.id).pedidoPc?.tomado) return;
    const marca = `${chaveLocal("dev")}-${Date.now()}`;
    await Sync.mudar(d.id, (x) => ({ pedidoPc: { ...x.pedidoPc, tomado: marca } }));
    await Sync.agora();
    // Outro PC pode ter ficado com o pedido no mesmo instante.
    if (Sync.doc(d.id).pedidoPc?.tomado !== marca) return;
    try {
      await enviarAoBot(d.id);
    } catch (e) {
      await Sync.mudar(d.id, { vintedRes: { ok: false, faltam: [], erro: e.message, quando: agoraIso() } });
      falhou(e);
    }
  };
  if (navigator.locks) await navigator.locks.request(`pedido-${d.id}`, { ifAvailable: true }, tratar);
  else await tratar(true);
}

/* ---------- copiar e partilhar ---------- */

async function levarFotos() {
  const d = Sync.doc(aberto);
  const nome = slugDe(nomeDe(d));
  const fotos = await Promise.all(fotosVinted(d).map(async (s, i) => new File([await Sync.foto(s)], `${nome}-${i + 1}.jpg`, { type: "image/jpeg" })));
  if (telemovel && navigator.canShare?.({ files: fotos })) {
    await navigator.share({ files: fotos }).catch((e) => { if (e.name !== "AbortError") throw e; });
    return;
  }
  for (const f of fotos) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    await new Promise((r) => setTimeout(r, 300));
  }
}
const slugDe = (t) => t.normalize("NFD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "").toLowerCase() || "sapatilhas";

/* ---------- definições ---------- */

function abrirDefinicoes() {
  $("def-gemini").value = chaveLocal("gemini");
  $("def-git").value = chaveLocal("git");
  $("def-gemini").type = $("def-git").type = "password";
  $("def-estado").textContent = "";
  $("def-versao").textContent = `Site v${VERSAO}${bot.versao ? `, extensão ${bot.versao}` : ""}`;
  if (!$("d-definicoes").open) $("d-definicoes").showModal();
}

async function guardarChaves() {
  await gravarChave("gemini", $("def-gemini").value);
  await gravarChave("git", $("def-git").value);
  const dizer = (t) => { $("def-estado").textContent = t; };
  dizer("Guardado. A testar...");
  const partes = [];
  if (chaveLocal("gemini")) {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", { headers: { "x-goog-api-key": chaveLocal("gemini") } }).catch(() => null);
    partes.push(!r ? "Gemini: sem ligação." : r.ok ? "Gemini: funciona." : "Gemini: a chave foi recusada.");
  } else partes.push("Gemini: falta a chave.");
  if (chaveLocal("git")) {
    Sync._pausaAte = 0;
    try {
      const { j } = await Sync._api("");
      partes.push(j.permissions?.push ? "GitHub: funciona." : "GitHub: o token não pode gravar.");
    } catch (e) { partes.push(e.status === 401 ? "GitHub: o token foi recusado." : `GitHub: ${e.message}`); }
  } else partes.push("GitHub: falta o token.");
  dizer(partes.join(" "));
  Sync.agora();
}

/* ---------- cliques ---------- */

const ACOES = {
  novo: abrirNovo,
  definicoes: abrirDefinicoes,
  sincronizar: () => { Sync._pausaAte = 0; Sync._etag = ""; if (!chaveLocal("git") || Sync.estado.tipo === "token_mau") abrirDefinicoes(); return Sync.agora(); },
  fechar: (el) => el.closest("dialog").close(),
  abrir: (el) => abrirDetalhe(el.dataset.id),
  criar: criarAnuncio,
  principal: (el) => { rascunho.principal = Number(el.dataset.i); gravarRascunho(); pintarNovo(); },
  "rascunho-tirar": (el) => {
    const i = Number(el.dataset.i);
    rascunho.fotos.splice(i, 1);
    if (rascunho.principal >= i && rascunho.principal) rascunho.principal -= 1;
    gravarRascunho();
    pintarNovo();
  },
  "limpar-rascunho": () => { rascunho = { fotos: [], principal: 0, tamanho: "", preco: "", custo: "" }; gravarRascunho(); pintarNovo(); },
  comparar: () => { verOriginal = !verOriginal; atualizarDetalhe(); },
  anterior: () => { verOriginal = false; return Sync.mudar(aberto, (d) => ({ foto: d.fotoAnterior, fotoAnterior: d.foto })); },
  "pedir-foto": abrirPedido,
  partida: (el) => { partida = el.dataset.foto; pintarPedido(); },
  refazer,
  continuar: () => tratarIA(aberto, { analisar: Sync.doc(aberto).ia?.analisar || !Sync.doc(aberto).marca }),
  vinted: () => meterNaVinted(aberto),
  fotos: levarFotos,
  copiar: async (el) => {
    await gravarCampos();
    const d = Sync.doc(aberto);
    await navigator.clipboard.writeText(el.dataset.que === "titulo" ? tituloDe(d) : descricaoDe(d));
    avisar(el.dataset.que === "titulo" ? "Título copiado." : "Descrição copiada.");
  },
  "texto-auto": () => Sync.mudar(aberto, { titulo: "", descricao: "" }),
  cor: (el) => Sync.mudar(aberto, (d) => {
    const atuais = coresDe(d).split(", ").filter(Boolean);
    const c = el.dataset.cor;
    return { cores: (atuais.includes(c) ? atuais.filter((x) => x !== c) : [...atuais, c].slice(-2)).join(", ") };
  }),
  estado: (el) => Sync.mudar(aberto, (d) => ({
    estado: el.dataset.estado,
    ...(el.dataset.estado === "vendida" ? { vendido_por: d.vendido_por || d.preco || "", vendido_em: d.vendido_em || agoraIso() } : {}),
    ...(el.dataset.estado === "vinted" ? { publicado_em: d.publicado_em || agoraIso() } : {}),
  })),
  "extra-tirar": (el) => {
    const s = Sync.doc(aberto).extras[Number(el.dataset.i)];
    return Sync.mudar(aberto, (d) => ({ extras: d.extras.filter((x) => x !== s) }));
  },
  "extra-antes": (el) => moverExtra(Number(el.dataset.i), -1),
  "extra-depois": (el) => moverExtra(Number(el.dataset.i), 1),
  apagar: async () => {
    const id = aberto;
    const apagado = Sync.doc(id).apagado;
    await Sync.mudar(id, { apagado: apagado ? "" : agoraIso() });
    $("d-detalhe").close();
    if (apagado) avisar("Anúncio recuperado.");
    else avisar("Anúncio apagado nos dois aparelhos.", { botao: "Anular", ms: 8000, aoClicar: () => Sync.mudar(id, { apagado: "" }) });
  },
  "mostrar-chaves": () => { const t = $("def-git").type === "password" ? "text" : "password"; $("def-gemini").type = $("def-git").type = t; },
  "guardar-chaves": guardarChaves,
};

const moverExtra = (i, passo) => Sync.mudar(aberto, (d) => {
  const x = [...d.extras];
  if (x[i + passo] === undefined) return {};
  [x[i], x[i + passo]] = [x[i + passo], x[i]];
  return { extras: x };
});

document.addEventListener("click", async (e) => {
  const aba = e.target.closest("[data-aba]");
  if (aba) { filtro = aba.dataset.aba; repintar(); return; }
  const el = e.target.closest("[data-acao]");
  if (el) {
    try { await ACOES[el.dataset.acao]?.(el); } catch (err) { falhou(err); }
  } else if (e.target.tagName === "DIALOG") {
    const r = e.target.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) e.target.close();
  }
});

document.addEventListener("change", (e) => {
  const destino = e.target.dataset?.fotos;
  if (!destino) return;
  const ficheiros = [...e.target.files];
  e.target.value = "";
  receberFotos(ficheiros, destino).catch(falhou);
});

for (const k of ["tamanho", "preco", "custo"]) {
  $(`novo-${k}`).addEventListener("input", (e) => { rascunho[k] = e.target.value; gravarRascunho(); });
}
$("procura").addEventListener("input", pintarLista);
$("ordem").addEventListener("change", pintarLista);

$("d-detalhe").addEventListener("close", () => {
  gravarCampos();
  // O evento chega depois: entretanto pode já estar outro anúncio aberto.
  if ($("d-detalhe").open) return;
  aberto = "";
  if (location.hash.startsWith("#a=")) history.replaceState(null, "", location.pathname);
});
window.addEventListener("popstate", () => {
  const id = decodeURIComponent((location.hash.match(/^#a=(.+)/) || [])[1] || "");
  if (id && Sync.doc(id)) abrirDetalhe(id);
  else if ($("d-detalhe").open) $("d-detalhe").close();
});

document.addEventListener("dragover", (e) => e.preventDefault());
document.addEventListener("drop", (e) => {
  e.preventDefault();
  const f = [...(e.dataTransfer?.files || [])].filter((x) => x.type.startsWith("image/"));
  if (f.length) receberFotos(f, $("d-detalhe").open ? "extras" : "rascunho").catch(falhou);
});
document.addEventListener("paste", (e) => {
  const f = [...(e.clipboardData?.files || [])].filter((x) => x.type.startsWith("image/"));
  if (f.length) receberFotos(f, $("d-detalhe").open ? "extras" : "rascunho").catch(falhou);
});

/* ---------- atualizações do site ---------- */

async function verVersao() {
  try {
    const v = (await (await fetch(`versao.json?t=${Date.now()}`, { cache: "no-store" })).json()).v;
    if (v <= VERSAO || Number(sessionStorage.getItem("martim-versao")) === v) return;
    if (emCurso.size || aMeter || document.querySelector("dialog[open]") || porGravar.size) return;
    sessionStorage.setItem("martim-versao", v);
    location.reload();
  } catch (e) {}
}

/* ---------- arranque ---------- */

/** Traz da memória da v32 o que nunca chegou ao GitHub. Corre uma vez, e só depois de ler o GitHub. */
async function trazerAntigos(antiga) {
  if (!Sync.recebeu || (await dbLer("meta", "migrado"))) return;
  for (const f of antiga.fichas) {
    if (!f?.id || !f.analise || Sync.doc(f.id)) continue;
    const guardar = async (b) => (b ? guardarFoto(b instanceof Blob ? b : new Blob([b], { type: "image/jpeg" })) : "");
    try {
      const fotos = { foto: await guardar(f.fotoBlob), original: await guardar(f.originalBlob), extras: [] };
      for (const b of f.extrasBlobs || []) fotos.extras.push(await guardar(b));
      if (!fotos.foto && !fotos.original) continue;
      await Sync.mudar(f.id, docDeFichaAntiga(f, fotos));
    } catch (e) {}
  }
  for (const f of antiga.fila) {
    if (rascunho.fotos.length || !f?.blob) continue;
    await receberFotosAntigas([f.blob, ...(f.extras || [])], f.tamanho).catch(() => {});
  }
  const g = JSON.parse(localStorage.getItem("fotos_sapatilhas_gastos_v1") || "null");
  if (g?.usd) {
    const dev = chaveLocal("dev");
    await Sync.mudar(`gastos-${dev}`, (x) => ({ tipo: "gastos", usd: (x.usd || 0) + g.usd, fotos: (x.fotos || 0) + (g.fotos || 0), dias: x.dias || {} }));
  }
  await dbGravar("meta", { id: "migrado", quando: agoraIso() });
}

async function receberFotosAntigas(blobs, tamanho) {
  for (const b of blobs) rascunho.fotos.push(await guardarFoto(await paraJpeg(b, 1600, 0.86)));
  rascunho.tamanho = String(tamanho || "");
  await gravarRascunho();
}

async function arranque() {
  const antiga = await lerMemoriaAntiga();
  // Ligações antigas com as chaves no endereço continuam a servir, e saem logo da barra.
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get("g") || h.get("git")) {
    if (h.get("g")) await gravarChave("gemini", h.get("g"));
    if (h.get("git")) await gravarChave("git", h.get("git"));
    history.replaceState(null, "", location.pathname);
  }
  await reporChaves(antiga);
  navigator.storage?.persist?.().catch(() => {});
  const r = await dbLer("meta", "rascunho").catch(() => null);
  if (r?.fotos) rascunho = { fotos: r.fotos, principal: r.principal || 0, tamanho: r.tamanho || "", preco: r.preco || "", custo: r.custo || "" };

  Sync.aoMudar = () => { pedirPintura(); verPedidos(); };
  Sync.aoEstado = (e) => {
    $("sinc").dataset.tipo = e.tipo;
    $("sinc-texto").textContent = e.texto;
    if (Sync.recebeu && !Sync.pintou) { Sync.pintou = true; pedirPintura(); }
  };
  await Sync.iniciar();
  repintar();
  const pedido = decodeURIComponent((location.hash.match(/^#a=(.+)/) || [])[1] || "");
  if (pedido && Sync.doc(pedido)) abrirDetalhe(pedido);
  await marcarInterrompidos();
  procurarBot();
  setTimeout(() => { if (!bot.ok) procurarBot(); }, 3000);

  let volta = 0;
  let ultimo = 0;
  const passo = async () => {
    volta += 1;
    // Sem token o GitHub só deixa espreitar 60 vezes por hora.
    const cada = chaveLocal("git") ? 3500 : 90000;
    if (Date.now() - ultimo >= cada) { ultimo = Date.now(); await Sync.agora(); await trazerAntigos(antiga); }
    if (volta % 5 === 0 && !telemovel) procurarBot();
    if (volta % 15 === 0) verVersao();
  };
  passo();
  const bater = () => passo().catch(() => {});
  try {
    const w = new Worker("tique.js");
    w.onmessage = bater;
    w.onerror = () => setInterval(bater, 4000);
  } catch (e) { setInterval(bater, 4000); }
  window.addEventListener("online", () => Sync.agora());
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) gravarCampos();
    else { ultimo = 0; passo().catch(() => {}); verVersao(); }
  });
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
}

arranque().catch(falhou);
