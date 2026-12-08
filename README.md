<p align="center">
  <img src="https://raw.githubusercontent.com/notafunnyguysudo/tv90_lista_opensource/refs/heads/main/cover.png" alt="TV90 — reconstrução independente" width="500">
</p>

# TV90 — reconstrução independente

## Sobre o projeto

A TV90 foi uma ideia muito interessante: uma espécie de televisão online, com canais, programação e uma interface que remetia à experiência de navegar pelos canais de TV. Em vez de simplesmente reunir vídeos em uma página, o projeto propunha uma programação organizada, com identidade própria e aquele clima de televisão de outras épocas.

Por considerar a proposta original especialmente criativa e interessante, tomei a liberdade de criar esta reconstrução independente e portátil, buscando preservar a experiência visual e a organização da TV90 para que esse material histórico não se perdesse.

## O que aconteceu com a TV90?

Com o passar do tempo, o site original deixou de estar disponível da mesma forma, e parte dos vídeos que compunham sua programação também saiu do ar. Isso tornou mais difícil revisitar a experiência e consultar o catálogo original.

Para recuperar parte desse trabalho, a playlist e os registros da programação foram resgatados a partir de capturas preservadas no **Internet Archive / Wayback Machine**, com o auxílio de ferramentas de inteligência artificial na análise, recuperação e organização das informações.

A recuperação inicial reuniu **1.002 registros**. Ao verificar os vídeos, porém, constatou-se que aproximadamente 200 deles já não estavam disponíveis no YouTube. Esse levantamento acabou servindo também como ponto de partida para uma nova etapa: procurar outros vídeos relacionados, identificar conteúdos que pudessem complementar a programação e ampliar gradualmente o catálogo para além do material recuperado inicialmente.

Assim, este projeto não se limita a reproduzir uma lista antiga: ele também funciona como uma base de pesquisa e preservação, ajudando a localizar conteúdos que ainda podem ser encontrados e a reconstruir, tanto quanto possível, o acervo associado à proposta original.

## Como executar localmente

O projeto pode ser executado diretamente no próprio computador, sem precisar acessar uma hospedagem. Basta clicar em "Baixar esse site", que baixará um arquivo chamado **`canal90tv.html`** e abri-lo em um navegador. Essa versão foi preparada para permitir a consulta local da interface e do catálogo, mantendo a experiência acessível mesmo quando o site original não estiver disponível. A reprodução dos vídeos, entretanto, depende de eles continuarem acessíveis no YouTube e de uma conexão com a internet.

## Modo TV com controle pelo celular

Na TV original, ao abrir o site numa Smart TV aparecia um QR code: escaneando com o celular, ele virava um controle remoto para ligar a TV, trocar canais e modos e mudar o volume. O `index.html` já tem o lado da TV desse recurso; a pasta `servidor/` traz a parte que faltava:

- **`servidor/server.js`**: servidor Node.js que serve o site e faz a "ponte" (WebSocket) entre a TV e os celulares.
- **`cast/controle.html`**: o controle remoto que abre no celular.
- **`qr/index.html`**: página para digitar o código de 4 números mostrado na TV (alternativa ao QR code).
- **`cast/tv-extra.js`**: mostra o QR code na tela da TV e envia ao celular modo, volume e lista de canais.

Para rodar (precisa do [Node.js](https://nodejs.org) 18 ou mais novo):

```sh
cd servidor
npm install
npm start
```

Depois abra `http://IP-DO-COMPUTADOR:8090` no navegador da TV (ela é detectada e entra no modo TV sozinha). Também dá para forçar o modo TV em qualquer navegador com `http://IP-DO-COMPUTADOR:8090/?sala`. No celular, escaneie o QR code ou acesse `IP-DO-COMPUTADOR:8090/qr` e digite o código. O celular precisa estar na mesma rede da TV e do computador.

O controle tem liga/desliga, canal +/−, volume +/−, mudo, teclado numérico, lista de canais, os modos Clássico/Ao Vivo/Kids/Música, navegação no menu da TV (setas, OK, voltar), legenda, relógio e timer. Vários celulares podem controlar a mesma TV, e o código continua o mesmo quando a TV recarrega a página.

Configuração opcional por variáveis de ambiente: `PORT` (padrão `8090`), `SITE_DIR` (pasta do site, padrão a pasta do repositório) e `DATA_FILE` (onde ficam salvas as TVs pareadas, padrão `servidor/data/salas.json`).

### Com Docker

Para rodar num servidor caseiro (ou em qualquer máquina com [Docker](https://docs.docker.com/get-docker/)) sem instalar o Node.js:

```sh
docker compose up -d --build
```

O site fica em `http://IP-DO-COMPUTADOR:8090`. Para usar outra porta, troque o lado esquerdo de `"8090:8090"` no `docker-compose.yml`. As TVs pareadas ficam no volume `tv90-dados`, então o código de cada TV continua o mesmo depois de reiniciar o container. Para atualizar depois de um `git pull`, rode o mesmo comando de novo.

### Vídeos no navegador da Smart TV

Muitos navegadores de TV (Samsung/Tizen, LG/webOS, Android TV) bloqueiam o vídeo do YouTube que tenta começar **com som** sozinho. O player fica parado na capa, com o logo do YouTube, e antes o site achava que o vídeo tinha sido removido e pulava para o próximo, que travava do mesmo jeito.

Agora, na TV:

- cada vídeo começa **sem som** (isso os navegadores deixam) e o som é ligado assim que ele está tocando;
- se o navegador não deixar ligar o som, o vídeo continua tocando mudo e aparece **"Aperte OK no controle para ligar o som"**. O OK é entregue direto ao player do YouTube, que é onde alguns navegadores exigem o clique;
- se nem mudo o vídeo começar, aparece **"Aperte OK para começar o vídeo"** em vez de pular. Só pula se, mesmo depois do OK, o vídeo não tocar (esse sim deve estar fora do ar);
- o mesmo player é reaproveitado de um vídeo para o outro, o que é mais leve para a TV;
- a TV é levada direto para o modo TV (`?sala&tv=1`), também em hospedagem estática ou em subpasta.

Se a sua TV não for detectada, abra `http://IP-DO-COMPUTADOR:8090/?sala&tv=1`. Para sair do modo TV num aparelho, use `?tv=0`.

O servidor também envia o site comprimido (gzip): a TV baixa cerca de 1,7 MB em vez de 4,2 MB.

Para diagnosticar uma TV, abra com `&diag=1` no fim do endereço: aparece um painel no rodapé, e cada linha também vai para o log do servidor.

### Vídeos indisponíveis

Parte do catálogo já não toca fora do YouTube (vídeos removidos, privados ou com embed desativado pelo dono). Esses vídeos nem entram no sorteio, em nenhum modo, inclusive na grade do Ao Vivo:

- **`tv90_indisponiveis.js`**: lista gerada por `node ferramentas/verifica-indisponiveis.mjs`, que confere todo o catálogo no YouTube. Um GitHub Action roda isso toda segunda-feira e publica a lista atualizada.
- Se um vídeo ficar indisponível depois disso, o site percebe na hora (pelo oEmbed do YouTube ou pelo erro do player), pula em cerca de 1 segundo e lembra dele no aparelho por 7 dias.

## No ar, de graça

### Cloudflare Workers (site completo, com o controle pelo celular)

O GitHub Pages só serve arquivos, e o controle pelo celular precisa de um servidor de WebSocket. O plano gratuito do Cloudflare Workers faz as duas coisas no mesmo endereço, com HTTPS: os arquivos do site e a "ponte" TV ↔ celular (em `cloudflare/worker.js`, o mesmo protocolo do `servidor/server.js`, usando Durable Objects).

Para publicar na sua conta do Cloudflare (precisa do Node.js 18+):

```sh
npm install
npx wrangler login     # uma vez, abre o navegador
npm run deploy
```

O endereço aparece no fim (algo como `https://tv90.SEU-SUBDOMINIO.workers.dev`). Na TV, abra esse endereço; no celular, escaneie o QR code. `npm run dev` roda a mesma versão localmente.

Para publicar sozinho a cada push no GitHub, crie no Cloudflare um token de API com o modelo "Edit Cloudflare Workers" e cadastre no repositório os secrets `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID` (Settings → Secrets and variables → Actions). O workflow `.github/workflows/deploy.yml` cuida do resto.

### GitHub Pages (espelho sem o controle)

O repositório também pode ser publicado pelo GitHub Pages (Settings → Pages → Deploy from a branch → `main` / raiz). Tudo funciona, inclusive na Smart TV, menos o controle pelo celular, porque o Pages não tem servidor.

## Sobre o conteúdo e os direitos autorais

Este é um projeto independente, sem vínculo, afiliação, parceria ou autorização do Canal 90 ou de seus responsáveis. A iniciativa é uma homenagem à ideia original e uma tentativa de preservar e tornar acessível sua estrutura histórica.

O projeto não hospeda nem distribui os arquivos de vídeo. O catálogo contém links que direcionam para vídeos disponibilizados no YouTube, plataforma que mantém seus próprios mecanismos para denúncias e solicitações de remoção de conteúdo protegido por direitos autorais. Caso algum titular de direitos ou responsável pelo conteúdo se sinta incomodado com a presença de determinado link, poderá utilizar os mecanismos oficiais do YouTube para solicitar a análise e, quando aplicável, a remoção do vídeo. O projeto respeitará solicitações legítimas relacionadas ao conteúdo referenciado.

## Sobre a versão reconstruída

Durante a adaptação, alguns elementos do projeto original foram retirados ou ajustados. **A seção/pedido de doações foi removida**, assim como outros elementos que não eram necessários para a finalidade desta reconstrução.

A intenção é manter o foco na experiência de navegação, nos canais, na programação e na descoberta dos vídeos, sem apresentar esta versão como se fosse o serviço original.

---

**Em resumo:** esta é uma reconstrução independente, feita por apreço à ideia da TV90. A proposta é preservar sua memória, recuperar o que ainda pode ser recuperado e ampliar o catálogo com referências a vídeos que continuam disponíveis, respeitando os mecanismos de direitos autorais da plataforma onde eles estão hospedados.
