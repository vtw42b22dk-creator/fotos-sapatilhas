# Fotos das sapatilhas

Site para tratar fotos de sapatilhas e gerar a ficha (título em inglês + descrição em português).

No telemóvel: https://vtw42b22dk-creator.github.io/fotos-sapatilhas/

## No telemóvel

1. Abre o link no Safari (iPhone) ou Chrome (Android).
2. Na primeira vez cola a chave Gemini. Fica só neste telemóvel.
3. **Novo anúncio** → escreve o **tamanho** (obrigatório, vai para a descrição).
4. **Tirar foto** ou **Galeria**. Se meteres várias, só a primeira ganha o fundo; as outras vão extra para a Vinted.
5. Escolhe **Copiar a original** ou **Corrigir defeitos** na foto de fundo.
6. Título e descrição saem no formato:
   - `New Balance FuelCell Rebel v5 Running Shoes Beige Brown`
   - `Sapatilhas New Balance FuelCell Rebel v5 em bege e castanho com sola creme. Modelo muito leve, confortável e em excelente estado de conservação. Tamanho 42.`
7. **Copiar tudo**, ou no Chrome do computador com o bot ligado **Copiar para a Vinted**.
8. Se a foto não ficou bem, **Corrigir foto** e diz ao Gemini o que alterar.

O canto do ecrã mostra o gasto da Gemini (hoje e total).

A Gemini vê o par na foto original e fotografa-o no mesmo sítio e ângulo do exemplo (mesa, planta, parede, sombras). Não cola a foto como veio (mão, de cima, cama). Sem marca de água.

Para ter o ícone no ecrã inicial:
- iPhone: Partilhar → Adicionar ao ecrã Início
- Android: menu do Chrome → Adicionar ao ecrã principal

## No computador

As pastas ficam todas dentro desta pasta do site:

- `entrada/` fotos novas
- `saida/` fotos prontas + fichas JSON + `fichas.csv`
- `saida/revisao/` pares para confirmares
- `processadas/` originais já usadas
- `fundo.jpg` cenário vazio
- `exemplo.jpg` pose e câmara de referência

Duplo clique em `abrir.bat` (Windows) ou `python server.py`.
