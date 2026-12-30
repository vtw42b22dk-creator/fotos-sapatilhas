#!/usr/bin/env python3
"""Site local para tratar fotos de sapatilhas e gerar a ficha técnica."""

from __future__ import annotations

import base64
import csv
import hashlib
import io
import json
import mimetypes
import os
import re
import shutil
import socket
import subprocess
import threading
import time
import traceback
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import requests
from PIL import Image, ImageOps

RAIZ = Path(__file__).resolve().parent
ENTRADA = RAIZ / "entrada"
SAIDA = RAIZ / "saida"
REVISAO = SAIDA / "revisao"
PROCESSADAS = RAIZ / "processadas"
DADOS = RAIZ / "dados"
REGISTO = DADOS / "registo.json"
TRABALHO = DADOS / "trabalho"
EXTRAS = DADOS / "extras"
ANUNCIOS = DADOS / "anuncios"
FUNDO = RAIZ / "fundo.jpg"
EXEMPLO = RAIZ / "exemplo.jpg"
CSV_FICHAS = SAIDA / "fichas.csv"
GASTOS = DADOS / "gastos.json"
OPCOES = DADOS / "opcoes.json"
PORTA = 8765

EXTENSOES = {".jpg", ".jpeg", ".png", ".webp"}
MODELOS_GEMINI = [
    "gemini-2.5-flash",
    "gemini-3.8-flash",
    "gemini-2.5-flash-lite",
    "gemini-3.5-flash",
]
MODELOS_GEMINI_IMAGEM = [
    "gemini-3.1-flash-image",
    "gemini-2.5-flash-image",
]
LIMITE_CONFIANCA = 0.55

PROMPT_GEMINI = """És um avaliador de sapatilhas usadas para anúncios na Vinted.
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
Usa acentos portugueses normais (ç, ã, ão, é).
"""

PROMPT_CENA = """Image 1 is the pair of sneakers to list. Keep their exact real identity: colors, materials, logos, mesh, sole, shape and any visible wear. Do not turn them into a different model or brand.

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
Photorealistic product photo. Portrait 3:4. No text overlay.
"""

PRECOS_USD = {
    "gemini-3.1-flash-image": {"input": 0.50, "outputText": 3.0, "outputImage": 60.0},
    "gemini-2.5-flash-image": {"input": 0.30, "outputText": 2.50, "outputImage": 30.0},
    "gemini-2.5-flash": {"input": 0.15, "outputText": 0.60, "outputImage": 0.0},
    "gemini-2.5-flash-lite": {"input": 0.075, "outputText": 0.30, "outputImage": 0.0},
    "gemini-3.8-flash": {"input": 0.75, "outputText": 3.75, "outputImage": 0.0},
    "gemini-3.5-flash": {"input": 0.30, "outputText": 2.50, "outputImage": 0.0},
}
USD_EUR = 0.92


def dia_local() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def gastos_vazios() -> dict:
    return {"usd": 0.0, "chamadas": 0, "fotos": 0, "hoje": {"dia": dia_local(), "usd": 0.0, "fotos": 0, "chamadas": 0}}


def ler_gastos() -> dict:
    data = gastos_vazios()
    if GASTOS.exists():
        try:
            lido = json.loads(GASTOS.read_text(encoding="utf-8"))
            if isinstance(lido, dict):
                data.update(lido)
        except Exception:
            pass
    hoje = data.get("hoje") if isinstance(data.get("hoje"), dict) else {}
    if hoje.get("dia") != dia_local():
        data["hoje"] = {"dia": dia_local(), "usd": 0.0, "fotos": 0, "chamadas": 0}
    return data


def gravar_gastos(data: dict) -> None:
    GASTOS.parent.mkdir(parents=True, exist_ok=True)
    GASTOS.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def usd_de_uso(modelo: str, usage: dict | None) -> float:
    p = PRECOS_USD.get(modelo) or PRECOS_USD["gemini-2.5-flash"]
    u = usage or {}
    image_out = 0.0
    text_out = 0.0
    for d in u.get("candidatesTokensDetails") or u.get("candidates_tokens_details") or []:
        n = float(d.get("tokenCount") or d.get("token_count") or 0)
        if str(d.get("modality") or "").upper() == "IMAGE":
            image_out += n
        else:
            text_out += n
    if not image_out and not text_out:
        text_out = float(u.get("candidatesTokenCount") or u.get("candidates_token_count") or 0)
    entrada = float(u.get("promptTokenCount") or u.get("prompt_token_count") or 0)
    usd = (entrada * p["input"] + text_out * p["outputText"] + image_out * p["outputImage"]) / 1_000_000
    if usd < 0.0001 and "image" in (modelo or ""):
        usd = 0.067
    return usd


def acrescentar_gasto(modelo: str, usage: dict | None, foto: bool) -> float:
    usd = usd_de_uso(modelo, usage)
    data = ler_gastos()
    data["usd"] = float(data.get("usd") or 0) + usd
    data["chamadas"] = int(data.get("chamadas") or 0) + 1
    if foto:
        data["fotos"] = int(data.get("fotos") or 0) + 1
    hoje = data.setdefault("hoje", {"dia": dia_local(), "usd": 0.0, "fotos": 0, "chamadas": 0})
    hoje["usd"] = float(hoje.get("usd") or 0) + usd
    hoje["chamadas"] = int(hoje.get("chamadas") or 0) + 1
    if foto:
        hoje["fotos"] = int(hoje.get("fotos") or 0) + 1
    gravar_gastos(data)
    return usd


def ler_opcoes() -> dict:
    data = {"corrigir_defeitos": False, "tamanho": ""}
    if OPCOES.exists():
        try:
            lido = json.loads(OPCOES.read_text(encoding="utf-8"))
            if isinstance(lido, dict):
                data.update(lido)
        except Exception:
            pass
    return data


def gravar_opcoes(data: dict) -> None:
    OPCOES.parent.mkdir(parents=True, exist_ok=True)
    OPCOES.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def prompt_cena(corrigir_defeitos: bool = False, pedido: str = "", tem_foto_atual: bool = False) -> str:
    extra = (
        "\n\nDefect policy: Also RETOUCH real wear (scuffs, stains, dirt, scratches, marks). Keep the exact model, colors, logos and shape. Do not invent a different pair."
        if corrigir_defeitos
        else "\n\nDefect policy: COPY REAL WEAR EXACTLY (stains, scuffs, scratches, dirt, holes, paint). Do NOT keep empty-shoe wrinkles, waves or rumpled fabric — those must be smoothed with shoe trees as described above. Do not remove actual defects."
    )
    if tem_foto_atual:
        extra += "\n\nImage 4 is the current listing photo. Apply the user correction to it. Keep the same table, plant, wall, camera, shoe trees and tucked laces unless the user asks otherwise."
    if pedido:
        extra += f"\n\nUser correction request (mandatory): {pedido}"
    return PROMPT_CENA + extra

ESQUEMA_GEMINI = {
    "type": "OBJECT",
    "properties": {
        "marca": {"type": "STRING"},
        "modelo_provavel": {"type": "STRING"},
        "tipo_en": {"type": "STRING"},
        "cor_en": {"type": "STRING"},
        "cor_pt": {"type": "STRING"},
        "sola_pt": {"type": "STRING"},
        "leveza": {"type": "STRING", "enum": ["muito", "super"]},
        "estado_geral": {"type": "STRING"},
        "defeitos": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "zona": {"type": "STRING"},
                    "tipo": {"type": "STRING"},
                    "gravidade": {"type": "STRING", "enum": ["baixa", "media", "alta"]},
                    "descricao": {"type": "STRING"},
                },
                "required": ["zona", "tipo", "gravidade", "descricao"],
            },
        },
        "confianca": {"type": "NUMBER"},
        "precisa_revisao_humana": {"type": "BOOLEAN"},
        "motivo_revisao": {"type": "STRING"},
    },
    "required": [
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
}

estado_lock = threading.Lock()
processo_lock = threading.Lock()
ESTADO = {
    "a_correr": False,
    "atual": "",
    "feitos": 0,
    "total": 0,
    "mensagens": [],
    "erro": "",
}


def agora_iso() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def carregar_env() -> dict:
    valores = {}
    caminho = RAIZ / ".env"
    if caminho.exists():
        for linha in caminho.read_text(encoding="utf-8").splitlines():
            linha = linha.strip()
            if not linha or linha.startswith("#") or "=" not in linha:
                continue
            chave, valor = linha.split("=", 1)
            valores[chave.strip()] = valor.strip().strip('"').strip("'")
    for chave in ("GEMINI_API_KEY", "PHOTOROOM_API_KEY", "PHOTOROOM_SANDBOX", "GITHUB_TOKEN", "GH_TOKEN"):
        if os.environ.get(chave):
            valores[chave] = os.environ[chave]
    sandbox = str(valores.get("PHOTOROOM_SANDBOX", "0")).strip().lower() in {"1", "true", "sim", "sandbox"}
    chave_pr = valores.get("PHOTOROOM_API_KEY", "")
    if sandbox and chave_pr and not chave_pr.startswith("sandbox_"):
        chave_pr = "sandbox_" + chave_pr
    if not sandbox and chave_pr.startswith("sandbox_"):
        chave_pr = chave_pr[len("sandbox_"):]
    valores["PHOTOROOM_API_KEY"] = chave_pr
    valores["PHOTOROOM_SANDBOX"] = sandbox
    return valores


def garantir_pastas() -> None:
    for pasta in (ENTRADA, SAIDA, REVISAO, PROCESSADAS, DADOS, TRABALHO, EXTRAS, ANUNCIOS):
        pasta.mkdir(parents=True, exist_ok=True)


def ip_privado(ip: str) -> bool:
    ip = (ip or "").split("%")[0]
    if ip in {"127.0.0.1", "::1"}:
        return True
    partes = ip.split(".")
    if len(partes) != 4:
        return False
    try:
        a, b = int(partes[0]), int(partes[1])
    except ValueError:
        return False
    return a == 10 or (a == 192 and b == 168) or (a == 172 and 16 <= b <= 31)


def ip_lan() -> str:
    candidatos = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.4)
        s.connect(("8.8.8.8", 80))
        candidatos.append(s.getsockname()[0])
        s.close()
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and ip not in candidatos:
                candidatos.append(ip)
    except Exception:
        pass
    for ip in candidatos:
        if ip_privado(ip) and not str(ip).startswith("127."):
            return ip
    return "127.0.0.1"


TUNEL = {"url": ""}


def garantir_cloudflared() -> Path | None:
    exe = RAIZ / "cloudflared.exe"
    if exe.exists() and exe.stat().st_size > 1_000_000:
        return exe
    url = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
    print("A descarregar o túnel seguro para o telemóvel...")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "fotos-sapatilhas"})
        with urllib.request.urlopen(req, timeout=180) as r, open(exe, "wb") as f:
            shutil.copyfileobj(r, f)
        return exe
    except Exception as e:
        print(f"Não descarreguei o túnel: {e}")
        if exe.exists():
            try:
                exe.unlink()
            except Exception:
                pass
        return None


def arrancar_tunel() -> None:
    exe = garantir_cloudflared()
    if not exe:
        print("Sem túnel seguro: o telemóvel no site oficial não consegue gravar neste PC.")
        return
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        proc = subprocess.Popen(
            [str(exe), "tunnel", "--url", f"http://127.0.0.1:{PORTA}", "--no-autoupdate"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            creationflags=flags,
        )
    except Exception as e:
        print(f"Não arranquei o túnel: {e}")
        return
    for linha in proc.stdout:
        texto = (linha or "").strip()
        if texto:
            print(texto)
        m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", texto, re.I)
        if m:
            TUNEL["url"] = m.group(0)
            print(f"Ligação segura do telemóvel: {TUNEL['url']}")
            print("O site oficial no telemóvel liga sozinho a este PC.")
            threading.Thread(target=publicar_pc_ligacao, daemon=True).start()
            break


def _bytes_de_b64(dados) -> bytes:
    if not dados:
        return b""
    texto = str(dados).strip()
    if not texto:
        return b""
    if "," in texto and texto[:5].lower() == "data:":
        texto = texto.split(",", 1)[1]
    try:
        return base64.b64decode(texto)
    except Exception:
        return b""


def gravar_bytes_b64(pasta: Path, nome: str, dados) -> str:
    bruto = _bytes_de_b64(dados)
    if not bruto:
        return ""
    alvo = pasta / nome
    alvo.write_bytes(bruto)
    return str(alvo.relative_to(RAIZ)).replace("\\", "/")


def gravar_anuncio_remoto(dados: dict) -> dict:
    garantir_pastas()
    ident = re.sub(r"[^a-zA-Z0-9._-]", "", str(dados.get("id") or "")) or str(int(time.time() * 1000))
    pasta = ANUNCIOS / ident
    pasta.mkdir(parents=True, exist_ok=True)
    foto = gravar_bytes_b64(pasta, "foto.jpg", dados.get("foto"))
    original = gravar_bytes_b64(pasta, "original.jpg", dados.get("original"))
    extras_rel = []
    extras = dados.get("extras") or []
    if not isinstance(extras, list):
        extras = []
    for i, extra in enumerate(extras, start=1):
        rel = gravar_bytes_b64(pasta, f"extra-{i}.jpg", extra)
        if rel:
            extras_rel.append(rel)
    if not foto:
        raise RuntimeError("Não recebi a foto tratada do telemóvel.")
    analise = dados.get("analise") if isinstance(dados.get("analise"), dict) else {}
    ficha = {
        "id": ident,
        "hash": ident,
        "ficheiro_original": str(dados.get("ficheiro_original") or "telemovel.jpg"),
        "foto_final": foto,
        "original_guardada": original,
        "extras_guardadas": extras_rel,
        "analise": analise,
        "precisa_revisao": bool(dados.get("precisa_revisao")),
        "motivos_revisao": dados.get("motivos_revisao") or [],
        "pasta": "saida/revisao" if dados.get("precisa_revisao") else "saida",
        "fonte_foto": dados.get("fonte_foto") or "gemini",
        "custo_usd": dados.get("custo_usd") or 0,
        "erros": dados.get("erros") or [],
        "processado_em": agora_iso(),
        "origem": "telemovel",
    }
    (pasta / "ficha.json").write_text(json.dumps(ficha, ensure_ascii=False, indent=2), encoding="utf-8")
    registo = ler_registo()
    registo.setdefault("ficheiros", {})[ident] = ficha
    gravar_registo(registo)
    escrever_csv(registo)
    titulo = analise.get("titulo_en") or ident
    acrescentar_msg(f"Recebi o anúncio do telemóvel: {titulo}")
    threading.Thread(target=publicar_anuncio_git, args=(ficha,), daemon=True).start()
    return ficha


def _ficheiro_b64(rel: str) -> str:
    if not rel:
        return ""
    alvo = caminho_seguro(rel)
    if not alvo:
        return ""
    return base64.b64encode(alvo.read_bytes()).decode("ascii")


def ficha_para_cliente(ficha: dict, com_bytes: bool = False) -> dict:
    out = dict(ficha)
    if com_bytes:
        out["foto_b64"] = _ficheiro_b64(ficha.get("foto_final") or "")
        out["original_b64"] = _ficheiro_b64(ficha.get("original_guardada") or "")
        out["extras_b64"] = [_ficheiro_b64(rel) for rel in (ficha.get("extras_guardadas") or [])]
    return out


def listar_anuncios(com_bytes: bool = False) -> list:
    garantir_pastas()
    por_id = {}
    if ANUNCIOS.exists():
        for pasta in ANUNCIOS.iterdir():
            fj = pasta / "ficha.json"
            if not fj.is_file():
                continue
            try:
                ficha = json.loads(fj.read_text(encoding="utf-8"))
            except Exception:
                continue
            if isinstance(ficha, dict) and ficha.get("id"):
                por_id[str(ficha["id"])] = ficha
    for item in (ler_registo().get("ficheiros") or {}).values():
        ident = str(item.get("id") or "")
        if ident:
            por_id.setdefault(ident, item)
    lista = list(por_id.values())
    lista.sort(key=lambda x: x.get("processado_em") or "", reverse=True)
    return [ficha_para_cliente(f, com_bytes) for f in lista[:40]]


def achar_anuncio(ident: str) -> dict | None:
    ident = str(ident or "").strip()
    if not ident:
        return None
    for ficha in listar_anuncios(com_bytes=False):
        if str(ficha.get("id")) == ident:
            return ficha
    return None


def apagar_anuncio(ident: str) -> None:
    ident = str(ident or "").strip()
    if not ident:
        raise RuntimeError("Falta o anúncio.")
    pasta = ANUNCIOS / ident
    if pasta.exists() and pasta.is_dir():
        shutil.rmtree(pasta, ignore_errors=True)
    registo = ler_registo()
    ficheiros = registo.setdefault("ficheiros", {})
    for chave, item in list(ficheiros.items()):
        if str(item.get("id") or chave) == ident:
            del ficheiros[chave]
    gravar_registo(registo)
    escrever_csv(registo)
    acrescentar_msg("Apaguei um anúncio nos dois lados.")
    threading.Thread(target=apagar_anuncio_git, args=(ident,), daemon=True).start()


GIT_LOCK = threading.Lock()


def pasta_repo_git() -> Path | None:
    candidatos = [
        RAIZ.parent / "fotos-sapatilhas-github",
        RAIZ / "fotos-sapatilhas-github",
    ]
    if (RAIZ / ".git").is_dir() and (RAIZ / "index.html").is_file():
        candidatos.insert(0, RAIZ)
    for pasta in candidatos:
        if (pasta / ".git").is_dir():
            return pasta
    return None


def git_run(repo: Path, args: list[str], timeout: int = 90) -> subprocess.CompletedProcess:
    env = os.environ.copy()
    env["GIT_TERMINAL_PROMPT"] = "0"
    return subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True,
        text=True,
        timeout=timeout,
        env=env,
    )


def ler_indice_git(repo: Path) -> dict:
    caminho = repo / "anuncios" / "indice.json"
    if not caminho.is_file():
        return {"v": 1, "anuncios": []}
    try:
        data = json.loads(caminho.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("anuncios"), list):
            return data
    except Exception:
        pass
    return {"v": 1, "anuncios": []}


def gravar_indice_git(repo: Path, indice: dict) -> None:
    pasta = repo / "anuncios"
    pasta.mkdir(parents=True, exist_ok=True)
    indice["v"] = 1
    indice["atualizado_em"] = agora_iso()
    (pasta / "indice.json").write_text(json.dumps(indice, ensure_ascii=False, indent=2), encoding="utf-8")


def copiar_para_git(ficha: dict) -> Path | None:
    repo = pasta_repo_git()
    if not repo:
        return None
    ident = re.sub(r"[^a-zA-Z0-9._-]", "", str(ficha.get("id") or ""))
    if not ident:
        return None
    destino = repo / "anuncios" / ident
    destino.mkdir(parents=True, exist_ok=True)

    def copia_rel(rel: str, nome: str) -> str:
        src = caminho_seguro(str(rel or ""))
        if not src or not src.is_file():
            local = ANUNCIOS / ident / nome
            src = local if local.is_file() else None
        if not src:
            return ""
        shutil.copy2(src, destino / nome)
        return f"anuncios/{ident}/{nome}"

    foto = copia_rel(str(ficha.get("foto_final") or ""), "foto.jpg")
    original = copia_rel(str(ficha.get("original_guardada") or ""), "original.jpg")
    extras: list[str] = []
    for i, rel in enumerate(ficha.get("extras_guardadas") or [], start=1):
        p = copia_rel(str(rel), f"extra-{i}.jpg")
        if p:
            extras.append(p)
    if not foto:
        return None
    analise = ficha.get("analise") if isinstance(ficha.get("analise"), dict) else {}
    ficha_git = {
        "id": ident,
        "hash": ident,
        "ficheiro_original": ficha.get("ficheiro_original") or "telemovel.jpg",
        "foto_final": foto,
        "original_guardada": original,
        "extras_guardadas": extras,
        "analise": analise,
        "precisa_revisao": bool(ficha.get("precisa_revisao")),
        "motivos_revisao": ficha.get("motivos_revisao") or [],
        "pasta": ficha.get("pasta") or "saida",
        "fonte_foto": ficha.get("fonte_foto") or "gemini",
        "custo_usd": ficha.get("custo_usd") or 0,
        "erros": ficha.get("erros") or [],
        "processado_em": ficha.get("processado_em") or agora_iso(),
        "origem": ficha.get("origem") or "pc",
    }
    (destino / "ficha.json").write_text(json.dumps(ficha_git, ensure_ascii=False, indent=2), encoding="utf-8")
    indice = ler_indice_git(repo)
    resto = [x for x in (indice.get("anuncios") or []) if str((x or {}).get("id")) != ident]
    resto.insert(0, {
        "id": ident,
        "processado_em": ficha_git["processado_em"],
        "precisa_revisao": ficha_git["precisa_revisao"],
        "titulo_en": analise.get("titulo_en") or ident,
    })
    indice["anuncios"] = resto[:40]
    gravar_indice_git(repo, indice)
    return destino


def git_publicar(mensagem: str) -> bool:
    repo = pasta_repo_git()
    if not repo:
        return False
    with GIT_LOCK:
        git_run(repo, ["add", "anuncios"])
        st = git_run(repo, ["status", "--porcelain", "anuncios"])
        if not (st.stdout or "").strip():
            return True
        commit = git_run(repo, ["commit", "-m", mensagem])
        texto = f"{commit.stdout or ''}{commit.stderr or ''}"
        if commit.returncode != 0 and "nothing to commit" not in texto:
            acrescentar_msg("Não consegui gravar os anúncios no GitHub.")
            return False
        git_run(repo, ["pull", "--rebase", "origin", "master"])
        push = git_run(repo, ["push", "origin", "HEAD"])
        if push.returncode != 0:
            acrescentar_msg("Os anúncios ficaram neste PC; o envio para o GitHub falhou.")
            return False
        acrescentar_msg("Anúncios gravados no GitHub — iguais no telemóvel e no PC, em qualquer internet.")
        return True


def publicar_anuncio_git(ficha: dict) -> None:
    try:
        if not copiar_para_git(ficha):
            return
        analise = ficha.get("analise") if isinstance(ficha.get("analise"), dict) else {}
        titulo = analise.get("titulo_en") or str(ficha.get("id") or "anuncio")
        git_publicar(f"Anuncio {titulo}")
    except Exception:
        traceback.print_exc()


def apagar_anuncio_git(ident: str) -> None:
    repo = pasta_repo_git()
    if not repo:
        return
    ident = re.sub(r"[^a-zA-Z0-9._-]", "", str(ident or ""))
    if not ident:
        return
    try:
        pasta = repo / "anuncios" / ident
        if pasta.exists():
            shutil.rmtree(pasta, ignore_errors=True)
        indice = ler_indice_git(repo)
        indice["anuncios"] = [x for x in (indice.get("anuncios") or []) if str((x or {}).get("id")) != ident]
        gravar_indice_git(repo, indice)
        git_publicar(f"Apagar anuncio {ident}")
    except Exception:
        traceback.print_exc()


def importar_anuncios_git() -> None:
    repo = pasta_repo_git()
    if not repo:
        return
    with GIT_LOCK:
        git_run(repo, ["pull", "--ff-only", "origin", "master"])
    pasta = repo / "anuncios"
    if not pasta.is_dir():
        return
    for item in pasta.iterdir():
        if not item.is_dir():
            continue
        fj = item / "ficha.json"
        foto = item / "foto.jpg"
        if not fj.is_file() or not foto.is_file():
            continue
        try:
            ficha_git = json.loads(fj.read_text(encoding="utf-8"))
        except Exception:
            continue
        ident = re.sub(r"[^a-zA-Z0-9._-]", "", str(ficha_git.get("id") or item.name))
        if not ident:
            continue
        destino = ANUNCIOS / ident
        existente = destino / "ficha.json"
        if existente.is_file():
            try:
                velha = json.loads(existente.read_text(encoding="utf-8"))
                if str(velha.get("processado_em") or "") >= str(ficha_git.get("processado_em") or ""):
                    continue
            except Exception:
                pass
        destino.mkdir(parents=True, exist_ok=True)
        shutil.copy2(foto, destino / "foto.jpg")
        orig = item / "original.jpg"
        if orig.is_file():
            shutil.copy2(orig, destino / "original.jpg")
        extras = []
        for extra in sorted(item.glob("extra-*.jpg")):
            shutil.copy2(extra, destino / extra.name)
            extras.append(str((destino / extra.name).relative_to(RAIZ)).replace("\\", "/"))
        ficha = dict(ficha_git)
        ficha["id"] = ident
        ficha["foto_final"] = str((destino / "foto.jpg").relative_to(RAIZ)).replace("\\", "/")
        ficha["original_guardada"] = str((destino / "original.jpg").relative_to(RAIZ)).replace("\\", "/") if orig.is_file() else ""
        ficha["extras_guardadas"] = extras
        (destino / "ficha.json").write_text(json.dumps(ficha, ensure_ascii=False, indent=2), encoding="utf-8")
        registo = ler_registo()
        registo.setdefault("ficheiros", {})[ident] = ficha
        gravar_registo(registo)
        acrescentar_msg(f"Recebi do GitHub o anúncio {(ficha.get('analise') or {}).get('titulo_en') or ident}.")


def publicar_pc_ligacao() -> None:
    repo = pasta_repo_git()
    tunel = str(TUNEL.get("url") or "").strip().rstrip("/")
    if not repo or not tunel:
        return
    pasta = repo / "anuncios"
    pasta.mkdir(parents=True, exist_ok=True)
    caminho = pasta / "pc.json"
    atual = {}
    try:
        atual = json.loads(caminho.read_text(encoding="utf-8"))
    except Exception:
        atual = {}
    if str(atual.get("api") or "").rstrip("/") == tunel:
        return
    dados = {
        "v": 1,
        "api": tunel,
        "lan": f"http://{ip_lan()}:{PORTA}",
        "atualizado_em": agora_iso(),
    }
    caminho.write_text(json.dumps(dados, ensure_ascii=False, indent=2), encoding="utf-8")
    git_publicar("Ligacao do PC para o telemovel")


def ciclo_git() -> None:
    while True:
        try:
            importar_anuncios_git()
            publicar_pc_ligacao()
        except Exception:
            traceback.print_exc()
        time.sleep(20)


def ler_registo() -> dict:
    if not REGISTO.exists():
        return {"ficheiros": {}}
    try:
        data = json.loads(REGISTO.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("ficheiros"), dict):
            return data
    except Exception:
        pass
    return {"ficheiros": {}}


def gravar_registo(registo: dict) -> None:
    tmp = REGISTO.with_suffix(".tmp")
    tmp.write_text(json.dumps(registo, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(REGISTO)


def hash_ficheiro(caminho: Path) -> str:
    h = hashlib.sha256()
    with caminho.open("rb") as f:
        for bloco in iter(lambda: f.read(1024 * 1024), b""):
            h.update(bloco)
    return h.hexdigest()


def slug(texto: str) -> str:
    texto = re.sub(r"[^A-Za-z0-9._-]+", "-", texto).strip("-._")
    return texto[:60] or "foto"


def listar_imagens(pasta: Path) -> list[Path]:
    if not pasta.exists():
        return []
    ficheiros = []
    for p in sorted(pasta.iterdir()):
        if p.is_file() and p.suffix.lower() in EXTENSOES:
            ficheiros.append(p)
    return ficheiros


def acrescentar_msg(texto: str) -> None:
    with estado_lock:
        ESTADO["mensagens"].append({"quando": agora_iso(), "texto": texto})
        ESTADO["mensagens"] = ESTADO["mensagens"][-80:]


def imagem_para_jpeg_bytes(caminho: Path, lado_max: int | None = None, qualidade: int = 90) -> bytes:
    with Image.open(caminho) as img:
        img = ImageOps.exif_transpose(img)
        img = img.convert("RGB")
        if lado_max:
            img.thumbnail((lado_max, lado_max), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=qualidade, optimize=True)
        return buf.getvalue()


def parse_json_solto(texto: str) -> dict:
    bruto = (texto or "").strip()
    tentativas = [bruto]
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", bruto, re.I)
    if fence:
        tentativas.append(fence.group(1).strip())
    bloco = re.search(r"\{[\s\S]*\}", bruto)
    if bloco:
        tentativas.append(bloco.group(0))
    for t in tentativas:
        try:
            data = json.loads(t)
            if isinstance(data, dict):
                return data
        except Exception:
            continue
    raise ValueError("A resposta da IA não veio em JSON válido.")


def corrigir_utf8(texto: str) -> str:
    t = str(texto or "")
    if "Ã" not in t:
        return t
    try:
        reparado = t.encode("latin-1").decode("utf-8")
        if reparado and reparado.count("Ã") < t.count("Ã"):
            return reparado
    except Exception:
        pass
    return t


def limpar_cor_en(texto: str) -> str:
    t = re.sub(r"\s*/\s*", " ", str(texto or ""))
    t = re.sub(r"[,]+", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def montar_textos(analise: dict, tamanho: str) -> dict:
    marca = str(analise.get("marca") or "").strip()
    modelo = str(analise.get("modelo_provavel") or "").strip()
    tipo = str(analise.get("tipo_en") or "Running Shoes").strip() or "Running Shoes"
    cor_en = limpar_cor_en(analise.get("cor_en") or analise.get("cor") or "")
    cor_pt = str(analise.get("cor_pt") or "").strip()
    sola = str(analise.get("sola_pt") or "").strip()
    leveza = "super" if str(analise.get("leveza") or "").strip().lower() == "super" else "muito"
    tam = str(tamanho or "").strip()
    titulo = " ".join(p for p in (marca, modelo, tipo, cor_en) if p)
    descricao = f"Sapatilhas {marca} {modelo} em {cor_pt or cor_en.lower()}"
    if sola:
        descricao += f" com sola {sola}"
    descricao += f". Modelo {leveza} leve, confortável e em excelente estado de conservação."
    if tam:
        descricao += f" Tamanho {tam}."
    return {
        "titulo_en": titulo,
        "descricao_pt": descricao,
        "tamanho": tam,
        "cor": cor_en,
    }


def gravidade_normalizada(valor: str) -> str:
    v = str(valor or "").strip().lower()
    v = v.replace("média", "media").replace("médio", "media")
    if v in {"baixa", "media", "alta"}:
        return v
    if v in {"low", "minor"}:
        return "baixa"
    if v in {"medium", "moderate"}:
        return "media"
    if v in {"high", "severe", "grave"}:
        return "alta"
    return "media"


def normalizar_analise(data: dict) -> dict:
    defeitos = []
    for item in data.get("defeitos") or []:
        if not isinstance(item, dict):
            continue
        defeitos.append(
            {
                "zona": str(item.get("zona") or "não especificada").strip(),
                "tipo": str(item.get("tipo") or "defeito").strip(),
                "gravidade": gravidade_normalizada(item.get("gravidade")),
                "descricao": str(item.get("descricao") or "").strip(),
            }
        )
    try:
        confianca = float(data.get("confianca"))
    except Exception:
        confianca = 0.0
    confianca = max(0.0, min(1.0, confianca))
    precisa = bool(data.get("precisa_revisao_humana"))
    if any(d["gravidade"] == "alta" for d in defeitos):
        precisa = True
    if confianca < LIMITE_CONFIANCA:
        precisa = True
    base = {
        "marca": corrigir_utf8(str(data.get("marca") or "").strip()),
        "modelo_provavel": corrigir_utf8(str(data.get("modelo_provavel") or "").strip()),
        "tipo_en": corrigir_utf8(str(data.get("tipo_en") or "Running Shoes").strip()) or "Running Shoes",
        "cor_en": limpar_cor_en(corrigir_utf8(str(data.get("cor_en") or data.get("cor") or "").strip())),
        "cor_pt": corrigir_utf8(str(data.get("cor_pt") or "").strip()),
        "sola_pt": corrigir_utf8(str(data.get("sola_pt") or "").strip()),
        "leveza": "super" if str(data.get("leveza") or "").strip().lower() == "super" else "muito",
        "cor": limpar_cor_en(corrigir_utf8(str(data.get("cor_en") or data.get("cor") or "").strip())),
        "tamanho": "",
        "estado_geral": corrigir_utf8(str(data.get("estado_geral") or "").strip()),
        "defeitos": defeitos,
        "confianca": round(confianca, 3),
        "precisa_revisao_humana": precisa,
        "motivo_revisao": corrigir_utf8(str(data.get("motivo_revisao") or "").strip()),
        "titulo_en": "",
        "descricao_pt": "",
    }
    base.update(montar_textos(base, ""))
    return base


def png_para_jpeg(dados: bytes) -> bytes:
    with Image.open(io.BytesIO(dados)) as img:
        if img.mode == "RGBA":
            base = Image.new("RGB", img.size, (255, 255, 255))
            base.paste(img, mask=img.getchannel("A"))
            img = base
        else:
            img = img.convert("RGB")
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=92, optimize=True)
        return buf.getvalue()


def analisar_gemini(caminho: Path, env: dict) -> dict:
    chave = env.get("GEMINI_API_KEY") or ""
    if not chave:
        raise RuntimeError("Falta a chave Gemini no ficheiro .env do site.")
    jpeg = imagem_para_jpeg_bytes(caminho, lado_max=2048, qualidade=88)
    corpo = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"text": PROMPT_GEMINI},
                    {
                        "inline_data": {
                            "mime_type": "image/jpeg",
                            "data": base64.b64encode(jpeg).decode("ascii"),
                        }
                    },
                ],
            }
        ],
        "generationConfig": {
            "temperature": 0.2,
            "responseMimeType": "application/json",
            "responseSchema": ESQUEMA_GEMINI,
        },
    }
    ultimo_erro = "Não consegui analisar a foto com o Gemini."
    for modelo in MODELOS_GEMINI:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent"
        for tentativa in range(3):
            try:
                res = requests.post(
                    url,
                    headers={"Content-Type": "application/json", "x-goog-api-key": chave},
                    json=corpo,
                    timeout=90,
                )
            except requests.RequestException as e:
                ultimo_erro = f"Falha de rede no Gemini: {e}"
                time.sleep(2 * (tentativa + 1))
                continue
            if res.status_code == 404:
                ultimo_erro = f"O modelo {modelo} não está disponível."
                break
            if res.status_code in {429, 500, 503}:
                ultimo_erro = f"Gemini ocupado ({res.status_code})."
                time.sleep(2 * (tentativa + 1))
                continue
            if res.status_code >= 400:
                try:
                    msg = res.json().get("error", {}).get("message") or res.text[:180]
                except Exception:
                    msg = res.text[:180]
                ultimo_erro = f"Gemini recusou o pedido: {msg}"
                if res.status_code in {401, 403}:
                    raise RuntimeError("A chave Gemini foi recusada. Verifica o ficheiro .env do site.")
                break
            data = res.json()
            partes = (((data.get("candidates") or [{}])[0].get("content") or {}).get("parts") or [])
            texto = "".join(p.get("text") or "" for p in partes).strip()
            if not texto:
                ultimo_erro = "O Gemini não devolveu texto."
                continue
            analise = normalizar_analise(parse_json_solto(texto))
            analise["modelo_gemini"] = modelo
            acrescentar_gasto(modelo, data.get("usageMetadata") or data.get("usage_metadata") or {}, False)
            return analise
    raise RuntimeError(ultimo_erro)


def extrair_imagem_gemini(data: dict) -> bytes | None:
    partes = (((data.get("candidates") or [{}])[0].get("content") or {}).get("parts") or [])
    for parte in partes:
        inline = parte.get("inlineData") or parte.get("inline_data") or {}
        bruto = inline.get("data")
        if bruto:
            return base64.b64decode(bruto)
    return None


def gerar_foto_cena(
    caminho: Path,
    env: dict,
    corrigir_defeitos: bool = False,
    pedido: str = "",
    foto_atual: bytes | None = None,
) -> dict:
    chave = env.get("GEMINI_API_KEY") or ""
    if not chave:
        raise RuntimeError("Falta a chave Gemini no ficheiro .env do site.")
    if not FUNDO.exists():
        raise RuntimeError("Não encontrei o fundo.jpg dentro do site.")
    if not EXEMPLO.exists():
        raise RuntimeError("Não encontrei o exemplo.jpg dentro do site.")

    produto = imagem_para_jpeg_bytes(caminho, lado_max=1600, qualidade=88)
    fundo = imagem_para_jpeg_bytes(FUNDO, lado_max=1600, qualidade=88)
    exemplo = imagem_para_jpeg_bytes(EXEMPLO, lado_max=1600, qualidade=88)
    partes = [
        {"text": prompt_cena(corrigir_defeitos, pedido, foto_atual is not None)},
        {"inline_data": {"mime_type": "image/jpeg", "data": base64.b64encode(produto).decode("ascii")}},
        {"inline_data": {"mime_type": "image/jpeg", "data": base64.b64encode(fundo).decode("ascii")}},
        {"inline_data": {"mime_type": "image/jpeg", "data": base64.b64encode(exemplo).decode("ascii")}},
    ]
    if foto_atual:
        partes.append({"inline_data": {"mime_type": "image/jpeg", "data": base64.b64encode(foto_atual).decode("ascii")}})
    corpo = {
        "contents": [
            {
                "role": "user",
                "parts": partes,
            }
        ],
        "generationConfig": {
            "responseModalities": ["TEXT", "IMAGE"],
            "imageConfig": {"aspectRatio": "3:4"},
        },
    }
    ultimo_erro = "O Gemini não devolveu a foto da cena."
    for modelo in MODELOS_GEMINI_IMAGEM:
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{modelo}:generateContent"
        for tentativa in range(3):
            try:
                res = requests.post(
                    url,
                    headers={"Content-Type": "application/json", "x-goog-api-key": chave},
                    json=corpo,
                    timeout=180,
                )
            except requests.RequestException as e:
                ultimo_erro = f"Falha de rede no Gemini (foto): {e}"
                time.sleep(2 * (tentativa + 1))
                continue
            if res.status_code == 404:
                ultimo_erro = f"O modelo {modelo} não está disponível."
                break
            if res.status_code in {429, 500, 503}:
                ultimo_erro = f"Gemini ocupado ({res.status_code})."
                time.sleep(3 * (tentativa + 1))
                continue
            if res.status_code >= 400:
                try:
                    msg = res.json().get("error", {}).get("message") or res.text[:180]
                except Exception:
                    msg = res.text[:180]
                ultimo_erro = f"Gemini recusou o pedido da foto: {msg}"
                if res.status_code in {401, 403}:
                    raise RuntimeError("A chave Gemini foi recusada. Verifica o ficheiro .env do site.")
                break
            data = res.json()
            bruto = extrair_imagem_gemini(data)
            if not bruto:
                ultimo_erro = "O Gemini analisou mas não gerou a fotografia."
                continue
            usd = acrescentar_gasto(modelo, data.get("usageMetadata") or data.get("usage_metadata") or {}, True)
            return {
                "bytes": png_para_jpeg(bruto),
                "incerteza": 0.0,
                "fonte": "gemini",
                "modelo": modelo,
                "custo_usd": usd,
            }
    raise RuntimeError(ultimo_erro)


def precisa_revisao(analise: dict | None, foto: dict | None, erros: list[str]) -> tuple[bool, list[str]]:
    motivos = []
    if erros:
        motivos.extend(erros)
    if not analise:
        motivos.append("A análise da foto falhou.")
    else:
        if analise.get("precisa_revisao_humana"):
            motivos.append(analise.get("motivo_revisao") or "O Gemini pediu revisão humana.")
        if any(d.get("gravidade") == "alta" for d in analise.get("defeitos") or []):
            motivos.append("Há pelo menos um defeito grave.")
        if float(analise.get("confianca") or 0) < LIMITE_CONFIANCA:
            motivos.append("A confiança da análise é baixa.")
    if not foto:
        motivos.append("A fotografia da cena falhou.")
    # unique preserve order
    vistos = []
    for m in motivos:
        if m and m not in vistos:
            vistos.append(m)
    return (len(vistos) > 0, vistos)


def caminho_trabalho(digest: str) -> Path:
    return TRABALHO / f"{digest}.json"


def ler_trabalho(digest: str) -> dict:
    caminho = caminho_trabalho(digest)
    if not caminho.exists():
        return {}
    try:
        data = json.loads(caminho.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def gravar_trabalho(digest: str, data: dict) -> None:
    caminho_trabalho(digest).write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def escrever_csv(registo: dict) -> None:
    campos = [
        "id",
        "ficheiro_original",
        "foto_final",
        "pasta",
        "marca",
        "modelo_provavel",
        "cor",
        "tamanho",
        "estado_geral",
        "titulo_en",
        "descricao_pt",
        "confianca",
        "incerteza_recorte",
        "precisa_revisao",
        "motivos_revisao",
        "defeitos",
        "processado_em",
    ]
    linhas = []
    for item in registo.get("ficheiros", {}).values():
        analise = item.get("analise") or {}
        defeitos = analise.get("defeitos") or []
        defeitos_txt = " | ".join(
            f"{d.get('zona')}: {d.get('tipo')} ({d.get('gravidade')})" for d in defeitos
        )
        linhas.append(
            {
                "id": item.get("id", ""),
                "ficheiro_original": item.get("ficheiro_original", ""),
                "foto_final": item.get("foto_final", ""),
                "pasta": item.get("pasta", ""),
                "marca": analise.get("marca", ""),
                "modelo_provavel": analise.get("modelo_provavel", ""),
                "cor": analise.get("cor", ""),
                "tamanho": analise.get("tamanho", ""),
                "estado_geral": analise.get("estado_geral", ""),
                "titulo_en": analise.get("titulo_en", ""),
                "descricao_pt": analise.get("descricao_pt", ""),
                "confianca": analise.get("confianca", ""),
                "incerteza_recorte": item.get("incerteza_recorte", ""),
                "precisa_revisao": "sim" if item.get("precisa_revisao") else "nao",
                "motivos_revisao": " | ".join(item.get("motivos_revisao") or []),
                "defeitos": defeitos_txt,
                "processado_em": item.get("processado_em", ""),
            }
        )
    with CSV_FICHAS.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=campos)
        writer.writeheader()
        writer.writerows(linhas)


def mover_sem_apagar(origem: Path, destino_pasta: Path) -> Path:
    destino_pasta.mkdir(parents=True, exist_ok=True)
    destino = destino_pasta / origem.name
    if destino.exists():
        destino = destino_pasta / f"{origem.stem}-{int(time.time())}{origem.suffix}"
    shutil.move(str(origem), str(destino))
    return destino


def recorte_ok(ficha: dict | None) -> bool:
    if not ficha:
        return False
    if ficha.get("fonte_foto") != "gemini":
        return False
    if ficha.get("erros"):
        return False
    foto = str(ficha.get("foto_final") or "")
    return bool(foto) and "-original" not in Path(foto).name


def apagar_se_existe(rel: str | None) -> None:
    if not rel:
        return
    alvo = RAIZ / rel
    try:
        if alvo.exists() and alvo.is_file():
            alvo.unlink()
    except Exception:
        pass


def apanhar_extras(nome_entrada: str, ident: str) -> list[str]:
    pasta = EXTRAS / nome_entrada
    if not pasta.is_dir():
        return []
    destino_pasta = PROCESSADAS / f"{ident}-extras"
    destino_pasta.mkdir(parents=True, exist_ok=True)
    rels = []
    for p in sorted(pasta.iterdir()):
        if not p.is_file() or p.suffix.lower() not in EXTENSOES:
            continue
        alvo = destino_pasta / p.name
        if alvo.exists():
            alvo = destino_pasta / f"{p.stem}-{int(time.time())}{p.suffix}"
        shutil.move(str(p), str(alvo))
        rels.append(str(alvo.relative_to(RAIZ)).replace("\\", "/"))
    shutil.rmtree(pasta, ignore_errors=True)
    return rels


def processar_ficheiro(caminho: Path, env: dict, registo: dict) -> dict:
    digest = hash_ficheiro(caminho)
    erros = []
    analise = None
    foto_info = None
    foto_bytes = None
    opcoes = ler_opcoes()
    corrigir_defeitos = bool(opcoes.get("corrigir_defeitos"))

    acrescentar_msg(f"A analisar {caminho.name} com o Gemini...")
    try:
        analise = analisar_gemini(caminho, env)
        if analise:
            analise.update(montar_textos(analise, str(opcoes.get("tamanho") or "")))
    except Exception as e:
        erros.append(str(e))
        analise = None

    foto_guardada = TRABALHO / f"{digest}-{int(time.time())}.jpg"
    acrescentar_msg(
        f"A fotografar {caminho.name} {'e a corrigir defeitos' if corrigir_defeitos else 'a copiar a original'}..."
    )
    try:
        resultado = gerar_foto_cena(caminho, env, corrigir_defeitos=corrigir_defeitos)
        foto_bytes = resultado["bytes"]
        foto_info = resultado
        foto_guardada.write_bytes(foto_bytes)
    except Exception as e:
        erros.append(str(e))
        foto_bytes = None
        foto_info = None

    if not analise and not foto_bytes:
        acrescentar_msg(f"{caminho.name} ficou na pasta entrada. Nada foi gasto com sucesso: {' '.join(erros)}")
        return {"erro": True, "ficheiro": caminho.name, "erros": erros}

    revisao, motivos = precisa_revisao(analise, foto_info, erros)
    pasta_destino = REVISAO if revisao else SAIDA
    ident = f"{datetime.now().strftime('%Y%m%d-%H%M%S-%f')}-{digest[:8]}-{slug(caminho.stem)}"
    foto_final_rel = ""
    if foto_bytes:
        foto_final = pasta_destino / f"{ident}.jpg"
        foto_final.write_bytes(foto_bytes)
        foto_final_rel = str(foto_final.relative_to(RAIZ)).replace("\\", "/")
    else:
        # Guarda a original na revisão para poderes ver o par à mão.
        copia = pasta_destino / f"{ident}-original{caminho.suffix.lower()}"
        shutil.copy2(caminho, copia)
        foto_final_rel = str(copia.relative_to(RAIZ)).replace("\\", "/")

    ficha = {
        "id": ident,
        "hash": digest,
        "ficheiro_original": caminho.name,
        "foto_final": foto_final_rel,
        "pasta": "saida/revisao" if revisao else "saida",
        "precisa_revisao": revisao,
        "motivos_revisao": motivos,
        "incerteza_recorte": None if not foto_info else foto_info.get("incerteza"),
        "fonte_foto": None if not foto_info else foto_info.get("fonte"),
        "modo_defeitos": "corrigir" if corrigir_defeitos else "copiar",
        "custo_usd": None if not foto_info else foto_info.get("custo_usd"),
        "sandbox": False,
        "analise": analise or {},
        "erros": erros,
        "processado_em": agora_iso(),
    }
    if caminho.parent.resolve() == PROCESSADAS.resolve():
        destino_original = caminho
    else:
        destino_original = mover_sem_apagar(caminho, PROCESSADAS)
    ficha["original_guardada"] = str(destino_original.relative_to(RAIZ)).replace("\\", "/")
    ficha["extras_guardadas"] = apanhar_extras(caminho.name, ident)
    ficha_path = pasta_destino / f"{ident}.json"
    ficha["ficha"] = str(ficha_path.relative_to(RAIZ)).replace("\\", "/")
    ficha_path.write_text(json.dumps(ficha, ensure_ascii=False, indent=2), encoding="utf-8")

    registo.setdefault("ficheiros", {})[ident] = ficha
    gravar_registo(registo)
    escrever_csv(registo)
    try:
        caminho_trabalho(digest).unlink(missing_ok=True)
        foto_guardada.unlink(missing_ok=True)
    except Exception:
        pass

    if revisao:
        acrescentar_msg(f"{caminho.name} ficou em saida/revisao para confirmares.")
    else:
        acrescentar_msg(f"{caminho.name} ficou pronto em saida/.")
    threading.Thread(target=publicar_anuncio_git, args=(ficha,), daemon=True).start()
    return ficha


def processar_novas() -> None:
    with processo_lock:
        try:
            env = carregar_env()
            garantir_pastas()
            if not env.get("GEMINI_API_KEY"):
                with estado_lock:
                    ESTADO["erro"] = "Falta a chave Gemini no ficheiro .env do site."
                return
            if not FUNDO.exists() or not EXEMPLO.exists():
                with estado_lock:
                    ESTADO["erro"] = "Faltam o fundo.jpg ou o exemplo.jpg dentro do site."
                return

            registo = ler_registo()
            feitos = 0
            tentados = set()
            primeira_ronda = True
            while True:
                ficheiros = [p for p in listar_imagens(ENTRADA) if p.resolve() not in tentados]
                with estado_lock:
                    ESTADO["a_correr"] = True
                    ESTADO["feitos"] = feitos
                    ESTADO["total"] = feitos + len(ficheiros)
                    ESTADO["atual"] = ""
                    ESTADO["erro"] = ""
                if not ficheiros:
                    if primeira_ronda:
                        acrescentar_msg("Não há fotos novas na pasta entrada do site.")
                    break
                acrescentar_msg(f"Encontrei {len(ficheiros)} foto(s) para tratar.")
                primeira_ronda = False
                for caminho in ficheiros:
                    tentados.add(caminho.resolve())
                    with estado_lock:
                        ESTADO["atual"] = caminho.name
                        ESTADO["feitos"] = feitos
                        ESTADO["total"] = feitos + len(ficheiros)
                    try:
                        processar_ficheiro(caminho, env, registo)
                        registo = ler_registo()
                    except Exception as e:
                        acrescentar_msg(f"Erro em {caminho.name}: {e}")
                        traceback.print_exc()
                    feitos += 1
                    with estado_lock:
                        ESTADO["feitos"] = feitos
        finally:
            with estado_lock:
                ESTADO["a_correr"] = False
                ESTADO["atual"] = ""
            acrescentar_msg("Processamento terminado.")


def resumo_site() -> dict:
    garantir_pastas()
    env = carregar_env()
    registo = ler_registo()
    fichas = list(registo.get("ficheiros", {}).values())
    por_id = {str(f.get("id") or f.get("hash") or i): f for i, f in enumerate(fichas)}
    for extra in listar_anuncios(com_bytes=False):
        ident = str(extra.get("id") or "")
        if ident and ident not in por_id:
            por_id[ident] = extra
            fichas.append(extra)
    fichas.sort(key=lambda x: x.get("processado_em") or "", reverse=True)
    with estado_lock:
        estado = dict(ESTADO)
        estado["mensagens"] = list(ESTADO["mensagens"])
    return {
        "ok": True,
        "sandbox": False,
        "tem_gemini": bool(env.get("GEMINI_API_KEY")),
        "tem_photoroom": False,
        "fundo": FUNDO.exists() and EXEMPLO.exists(),
        "gastos": ler_gastos(),
        "modo_defeitos": "corrigir" if ler_opcoes().get("corrigir_defeitos") else "copiar",
        "bot_vinted": False,
        "entrada": [p.name for p in listar_imagens(ENTRADA)],
        "prontas": [f for f in fichas if not f.get("precisa_revisao")],
        "revisao": [f for f in fichas if f.get("precisa_revisao")],
        "total_processadas": len(fichas),
        "estado": estado,
        "pastas": {
            "entrada": "entrada",
            "saida": "saida",
            "revisao": "saida/revisao",
            "processadas": "processadas",
            "fundo": "fundo.jpg",
            "exemplo": "exemplo.jpg",
        },
    }


def caminho_seguro(rel: str) -> Path | None:
    rel = urllib.parse.unquote(rel or "").replace("\\", "/").lstrip("/")
    if not rel or ".." in Path(rel).parts:
        return None
    alvo = (RAIZ / rel).resolve()
    try:
        alvo.relative_to(RAIZ)
    except ValueError:
        return None
    if not alvo.exists() or not alvo.is_file():
        return None
    return alvo


def aprovar_revisao(ident: str) -> dict:
    registo = ler_registo()
    alvo = None
    digest = None
    for h, item in registo.get("ficheiros", {}).items():
        if item.get("id") == ident:
            alvo = item
            digest = h
            break
    if not alvo:
        raise RuntimeError("Não encontrei essa ficha.")
    if not alvo.get("precisa_revisao"):
        return alvo

    for chave in ("foto_final", "ficha"):
        rel = alvo.get(chave)
        if not rel:
            continue
        origem = RAIZ / rel
        if origem.exists():
            destino = SAIDA / origem.name
            if destino.exists():
                destino = SAIDA / f"{origem.stem}-aprovada{origem.suffix}"
            shutil.move(str(origem), str(destino))
            alvo[chave] = str(destino.relative_to(RAIZ)).replace("\\", "/")

    alvo["precisa_revisao"] = False
    alvo["pasta"] = "saida"
    alvo["aprovado_em"] = agora_iso()
    if alvo.get("ficha"):
        ficha_path = RAIZ / alvo["ficha"]
        ficha_path.write_text(json.dumps(alvo, ensure_ascii=False, indent=2), encoding="utf-8")
    registo["ficheiros"][digest] = alvo
    gravar_registo(registo)
    escrever_csv(registo)
    acrescentar_msg(f"Aprovaste {alvo.get('ficheiro_original')}.")
    return alvo


def achar_ficha(ident: str) -> tuple[str | None, dict | None]:
    registo = ler_registo()
    for chave, item in (registo.get("ficheiros") or {}).items():
        if item.get("id") == ident:
            return chave, item
    return None, None


def corrigir_ficha(ident: str, pedido: str, corrigir_defeitos: bool) -> dict:
    pedido = (pedido or "").strip()
    if not pedido:
        raise RuntimeError("Escreve o que o Gemini deve corrigir.")
    chave, ficha = achar_ficha(ident)
    if not ficha:
        raise RuntimeError("Não encontrei esse par.")
    original_rel = ficha.get("original_guardada")
    original = RAIZ / original_rel if original_rel else None
    if not original or not original.exists():
        raise RuntimeError("Não tenho a foto original deste par. Carrega-a outra vez.")
    foto_atual = None
    if ficha.get("foto_final"):
        atual = RAIZ / ficha["foto_final"]
        if atual.exists() and atual.is_file():
            foto_atual = atual.read_bytes()
    env = carregar_env()
    acrescentar_msg(f"A corrigir {ficha.get('ficheiro_original')}...")
    resultado = gerar_foto_cena(
        original,
        env,
        corrigir_defeitos=True,
        pedido=pedido,
        foto_atual=foto_atual,
    )
    rel_foto = ficha.get("foto_final") or ""
    destino = RAIZ / rel_foto if rel_foto else (SAIDA / f"{ficha['id']}.jpg")
    if destino.suffix.lower() not in {".jpg", ".jpeg"}:
        destino = destino.with_suffix(".jpg")
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_bytes(resultado["bytes"])
    ficha["foto_final"] = str(destino.relative_to(RAIZ)).replace("\\", "/")
    ficha["fonte_foto"] = "gemini"
    ficha["ultimo_pedido"] = pedido
    ficha["processado_em"] = agora_iso()
    ficha["custo_usd"] = resultado.get("custo_usd")
    if ficha.get("ficha"):
        ficha_path = RAIZ / ficha["ficha"]
        ficha_path.write_text(json.dumps(ficha, ensure_ascii=False, indent=2), encoding="utf-8")
    registo = ler_registo()
    if chave:
        registo.setdefault("ficheiros", {})[chave] = ficha
        gravar_registo(registo)
        escrever_csv(registo)
    acrescentar_msg(f"Corrigi {ficha.get('ficheiro_original')}.")
    return ficha


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(RAIZ), **kwargs)

    def log_message(self, format, *args):
        print("[%s] %s" % (self.log_date_time_string(), format % args))

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        caminho = (self.path or "").split("?", 1)[0].lower()
        if caminho.endswith((".js", ".css", ".html", ".webmanifest")) or caminho in {"/", "/index.html", "/receber.html"}:
            self.send_header("Cache-Control", "no-store, max-age=0")
            self.send_header("Pragma", "no-cache")
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def _json(self, codigo: int, payload: dict) -> None:
        corpo = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(codigo)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(corpo)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(corpo)

    def _ler_json(self) -> dict:
        tamanho = int(self.headers.get("Content-Length") or 0)
        if tamanho <= 0:
            return {}
        bruto = self.rfile.read(tamanho)
        if not bruto:
            return {}
        return json.loads(bruto.decode("utf-8"))

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        nome = parsed.path.lower()
        if nome.endswith(".env") or "/.env" in nome or nome.endswith(".py"):
            self._json(404, {"ok": False, "erro": "Ficheiro não encontrado."})
            return
        if parsed.path == "/api/estado":
            self._json(200, resumo_site())
            return
        if parsed.path == "/api/chave-local":
            if not ip_privado(self.client_address[0]):
                self._json(403, {"ok": False, "erro": "Só neste computador ou na rede de casa."})
                return
            env = carregar_env()
            self._json(200, {
                "ok": True,
                "gemini": env.get("GEMINI_API_KEY") or "",
                "github": env.get("GITHUB_TOKEN") or env.get("GH_TOKEN") or "",
            })
            return
        if parsed.path == "/api/pc-info":
            ip = ip_lan()
            tunel = str(TUNEL.get("url") or "").strip()
            self._json(200, {
                "ok": True,
                "lan": ip,
                "porta": PORTA,
                "url": f"http://{ip}:{PORTA}/",
                "tunel": tunel,
            })
            return
        if parsed.path == "/api/anuncios":
            self._json(200, {"ok": True, "anuncios": listar_anuncios(com_bytes=False)})
            return
        if parsed.path == "/api/anuncio":
            qs = urllib.parse.parse_qs(parsed.query)
            ident = str((qs.get("id") or [""])[0]).strip()
            ficha = achar_anuncio(ident)
            if not ficha:
                self._json(404, {"ok": False, "erro": "Não encontrei esse anúncio."})
                return
            self._json(200, {"ok": True, "ficha": ficha_para_cliente(ficha, com_bytes=True)})
            return
        if parsed.path == "/api/ficheiro":
            qs = urllib.parse.parse_qs(parsed.query)
            alvo = caminho_seguro((qs.get("p") or [""])[0])
            if not alvo:
                self._json(404, {"ok": False, "erro": "Ficheiro não encontrado."})
                return
            tipo = mimetypes.guess_type(str(alvo))[0] or "application/octet-stream"
            dados = alvo.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", tipo)
            self.send_header("Content-Length", str(len(dados)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(dados)
            return
        if parsed.path in {"/", "/index.html"}:
            self.path = "/index.html"
        return super().do_GET()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        try:
            if parsed.path == "/api/upload":
                self._upload()
                return
            if parsed.path == "/api/processar":
                self._processar()
                return
            if parsed.path == "/api/aprovar":
                dados = self._ler_json()
                ficha = aprovar_revisao(str(dados.get("id") or ""))
                self._json(200, {"ok": True, "ficha": ficha})
                return
            if parsed.path == "/api/opcoes":
                dados = self._ler_json()
                opcoes = ler_opcoes()
                if "corrigir_defeitos" in dados:
                    opcoes["corrigir_defeitos"] = bool(dados.get("corrigir_defeitos"))
                if "tamanho" in dados:
                    opcoes["tamanho"] = str(dados.get("tamanho") or "").strip()
                gravar_opcoes(opcoes)
                self._json(200, {"ok": True, "opcoes": opcoes})
                return
            if parsed.path == "/api/corrigir":
                dados = self._ler_json()
                ficha = corrigir_ficha(
                    str(dados.get("id") or ""),
                    str(dados.get("pedido") or ""),
                    bool(dados.get("corrigir_defeitos")),
                )
                self._json(200, {"ok": True, "ficha": ficha})
                return
            if parsed.path == "/api/anuncio":
                dados = self._ler_json()
                ficha = gravar_anuncio_remoto(dados)
                self._json(200, {"ok": True, "ficha": ficha})
                return
            if parsed.path == "/api/apagar":
                dados = self._ler_json()
                apagar_anuncio(str(dados.get("id") or ""))
                self._json(200, {"ok": True})
                return
            self._json(404, {"ok": False, "erro": "Rota desconhecida."})
        except Exception as e:
            self._json(400, {"ok": False, "erro": str(e)})

    def _gravar_bytes_foto(self, item: dict) -> tuple[str, bytes]:
        nome = Path(str(item.get("nome") or "foto.jpg")).name
        ext = Path(nome).suffix.lower()
        if ext not in EXTENSOES:
            if not ext:
                ext = ".jpg"
                nome = f"{nome}{ext}"
            else:
                raise RuntimeError(f"Formato não suportado: {nome}")
        bruto = base64.b64decode(item.get("dados") or "")
        if not bruto:
            raise RuntimeError(f"Ficheiro vazio: {nome}")
        return nome, bruto

    def _upload(self):
        dados = self._ler_json()
        ficheiros = dados.get("ficheiros") or []
        if not isinstance(ficheiros, list) or not ficheiros:
            raise RuntimeError("Não recebi nenhuma foto.")
        if dados.get("tamanho"):
            opcoes = ler_opcoes()
            opcoes["tamanho"] = str(dados.get("tamanho") or "").strip()
            gravar_opcoes(opcoes)
        garantir_pastas()
        para = Path(str(dados.get("para") or "")).name
        guardados = []
        ignorados = []
        if para:
            if not (ENTRADA / para).exists():
                raise RuntimeError("Não encontrei a foto principal para estes extras.")
            pasta_ex = EXTRAS / para
            pasta_ex.mkdir(parents=True, exist_ok=True)
            ja = len([p for p in pasta_ex.iterdir() if p.is_file() and p.suffix.lower() in EXTENSOES])
            for i, item in enumerate(ficheiros, start=1):
                try:
                    nome, bruto = self._gravar_bytes_foto(item)
                except RuntimeError as e:
                    ignorados.append({"nome": str(item.get("nome") or "foto"), "motivo": str(e)})
                    continue
                ext = Path(nome).suffix.lower() or ".jpg"
                alvo = pasta_ex / f"extra-{ja + i}{ext}"
                alvo.write_bytes(bruto)
                guardados.append(alvo.name)
            acrescentar_msg(f"Guardei {len(guardados)} extra(s) para a Vinted.")
            self._json(200, {"ok": True, "guardados": guardados, "ignorados": ignorados})
            return
        so_primeira = bool(dados.get("so_primeira"))
        extras_items = []
        if so_primeira and len(ficheiros) > 1:
            extras_items = ficheiros[1:]
            ficheiros = ficheiros[:1]
        carimbo = int(time.time() * 1000)
        for item in ficheiros:
            try:
                nome, bruto = self._gravar_bytes_foto(item)
            except RuntimeError as e:
                ignorados.append({"nome": str(item.get("nome") or "foto"), "motivo": str(e)})
                continue
            ext = Path(nome).suffix.lower() or ".jpg"
            destino = ENTRADA / f"{Path(nome).stem}-{carimbo}{ext}"
            n = 1
            while destino.exists():
                n += 1
                destino = ENTRADA / f"{Path(nome).stem}-{carimbo}-{n}{ext}"
            destino.write_bytes(bruto)
            guardados.append(destino.name)
            acrescentar_msg(f"Recebi {destino.name} para tratar.")
            if extras_items:
                pasta_ex = EXTRAS / destino.name
                pasta_ex.mkdir(parents=True, exist_ok=True)
                for i, extra in enumerate(extras_items, start=1):
                    try:
                        _, ebruto = self._gravar_bytes_foto(extra)
                    except RuntimeError:
                        continue
                    eext = Path(str(extra.get("nome") or "extra.jpg")).suffix.lower()
                    if eext not in EXTENSOES:
                        eext = ".jpg"
                    (pasta_ex / f"extra-{i}{eext}").write_bytes(ebruto)
        if not guardados:
            raise RuntimeError("Não consegui guardar nenhuma foto.")
        self._json(200, {"ok": True, "guardados": guardados, "ignorados": ignorados})

    def _processar(self):
        with estado_lock:
            if ESTADO["a_correr"]:
                self._json(200, {"ok": True, "ja_estava": True})
                return
            ESTADO["a_correr"] = True
            ESTADO["erro"] = ""
        threading.Thread(target=processar_novas, daemon=True).start()
        self._json(200, {"ok": True, "iniciado": True})


def main() -> None:
    garantir_pastas()
    if not REGISTO.exists():
        gravar_registo({"ficheiros": {}})
    lan = ip_lan()
    threading.Thread(target=arrancar_tunel, daemon=True).start()
    threading.Thread(target=ciclo_git, daemon=True).start()
    servidor = ThreadingHTTPServer(("0.0.0.0", PORTA), Handler)
    print(f"Site das fotos: http://127.0.0.1:{PORTA}")
    print(f"No telemóvel (mesmo Wi-Fi): http://{lan}:{PORTA}")
    print("Pastas dentro do site: entrada/, saida/, saida/revisao/, processadas/")
    print("Deixa esta janela aberta enquanto usas o site.")
    print("Depois clica Enviar chave ao telemóvel: o telemóvel grava os anúncios neste PC.")
    try:
        servidor.serve_forever()
    except KeyboardInterrupt:
        print("\nSite fechado.")
        servidor.server_close()


if __name__ == "__main__":
    main()
