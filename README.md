# Fotos das sapatilhas

Site para tratar fotos de sapatilhas e gerar a ficha (título em inglês + descrição em português).

No telemóvel: https://vtw42b22dk-creator.github.io/fotos-sapatilhas/

## No telemóvel

1. Abre o link no Safari (iPhone) ou Chrome (Android).
2. Na primeira vez cola a chave Gemini. Fica só neste telemóvel.
3. **Tirar foto** ou **Galeria**.
4. **Processar fotos novas**.
5. Copia o título e a descrição, e **Guardar foto**.
6. Se houver defeito grave ou dúvida no modelo, o par aparece em **Para rever**.

A Gemini vê o par na foto original e fotografa-o no mesmo sítio e ângulo do exemplo (mesa, planta, parede, sombras). Não cola a foto como veio (mão, de cima, cama). Sem marca de água.

Para ter o ícone no ecrã inicial:
- iPhone: Partilhar → Adicionar ao ecrã Início
- Android: menu do Chrome → Adicionar ao ecrã principal

Se uma foto antiga ficou mal, **Apagar e repetir** e processa outra vez.

No Chrome do computador, com o bot da Vinted ligado, **Mandar para a Vinted** cola a foto, o título e a descrição num anúncio novo. O bot não publica — revês e clicas tu.

## No computador

As pastas ficam todas dentro desta pasta do site:

- `entrada/` fotos novas
- `saida/` fotos prontas + fichas JSON + `fichas.csv`
- `saida/revisao/` pares para confirmares
- `processadas/` originais já usadas
- `fundo.jpg` cenário vazio
- `exemplo.jpg` pose e câmara de referência

Duplo clique em `abrir.bat` (Windows) ou `python server.py`.
