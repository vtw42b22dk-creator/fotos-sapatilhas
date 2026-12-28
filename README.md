# Fotos das sapatilhas

Site para tratar fotos de sapatilhas e gerar a ficha (título em inglês + descrição em português).

No telemóvel: https://vtw42b22dk-creator.github.io/fotos-sapatilhas/

## No telemóvel

1. Abre o link no Safari (iPhone) ou Chrome (Android).
2. Na primeira vez cola a chave Gemini. Fica só neste telemóvel.
3. Antes de processar, escolhe **Copiar a original** ou **Corrigir defeitos**.
4. **Tirar foto** ou **Galeria**. Podes repetir a mesma foto à vontade.
5. **Processar fotos novas**.
6. Se quiseres mudar a foto, **Corrigir foto** e diz ao Gemini o que alterar.
7. No Chrome do computador com o bot ligado, **Mandar para a Vinted**.
8. Copia o título e a descrição, ou guarda a foto.

O canto do ecrã mostra o gasto da Gemini (hoje e total).

A Gemini vê o par na foto original e fotografa-o no mesmo sítio e ângulo do exemplo (mesa, planta, parede, sombras). Não cola a foto como veio (mão, de cima, cama). Sem marca de água.

Para ter o ícone no ecrã inicial:
- iPhone: Partilhar → Adicionar ao ecrã Início
- Android: menu do Chrome → Adicionar ao ecrã principal

Se a foto não ficou bem, **Corrigir foto** e diz o que mudar. Podes repetir a mesma original à vontade.

## No computador

As pastas ficam todas dentro desta pasta do site:

- `entrada/` fotos novas
- `saida/` fotos prontas + fichas JSON + `fichas.csv`
- `saida/revisao/` pares para confirmares
- `processadas/` originais já usadas
- `fundo.jpg` cenário vazio
- `exemplo.jpg` pose e câmara de referência

Duplo clique em `abrir.bat` (Windows) ou `python server.py`.
