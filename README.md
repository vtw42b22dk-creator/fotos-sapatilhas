# Fotos das sapatilhas

Site para tratar fotos de sapatilhas e gerar a ficha (título em inglês + descrição em português).

No telemóvel: https://vtw42b22dk-creator.github.io/fotos-sapatilhas/

## No telemóvel

1. Abre o link no Safari (iPhone) ou Chrome (Android).
2. Na primeira vez cola as chaves Gemini e Photoroom. Ficam só neste telemóvel.
3. **Tirar foto** ou **Galeria**.
4. **Processar fotos novas**.
5. Copia o título e a descrição, e **Guardar foto**.
6. Se o recorte estiver incerto ou houver defeito grave, o par aparece em **Para rever**.

Para ter o ícone no ecrã inicial:
- iPhone: Partilhar → Adicionar ao ecrã Início
- Android: menu do Chrome → Adicionar ao ecrã principal

O Sandbox da Photoroom é gratuito e põe marca de água. Para fotos finais, desliga o Sandbox nas Chaves e usa a chave de produção.

## No computador

As pastas ficam todas dentro desta pasta do site:

- `entrada/` fotos novas
- `saida/` fotos prontas + fichas JSON + `fichas.csv`
- `saida/revisao/` pares para confirmares
- `processadas/` originais já usadas
- `fundo.jpg` fundo fixo

Duplo clique em `abrir.bat` (Windows) ou `python server.py`.
