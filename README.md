# Heard

[Abrir o Heard](https://realkalashnikov-heard.vercel.app/) · [GitHub Pages](https://realkalashnikov.github.io/heard/). Busque músicas, artistas e álbuns no YouTube Music, navegue pelas estantes da página inicial e ouça áudio direto e sem anúncios pelo reprodutor em segundo plano. A disponibilidade de reprodução depende do YouTube e da região.

Favoritas e arquivos importados ficam no dispositivo entre sessões. Em **Tocando agora**, abra **Letras** para acompanhar os versos ou clique numa linha para ouvi-la. O Heard prefere tempos por palavra, depois por linha e, por último, texto simples. Consulta Deezer, Musixmatch (API desktop), LRCLIB e Letras.mus sem exigir chave pessoal. A disponibilidade depende da gravação e da licença de cada fonte.

Em **Ajustes → Reprodução**, escolha **Sem intervalo** (pré-carrega a próxima faixa), **Crossfade** (até quatro segundos) ou **Automix** (antecipa a mistura quando o final fica mais baixo). Se a plataforma não oferecer leitura do nível de áudio, Automix usa uma transição curta. A continuidade depende do buffer e do decodificador do dispositivo. O SponsorBlock continua configurável por categoria.

| Biblioteca e miniplayer | Capa centralizada |
| --- | --- |
| ![Biblioteca no navegador com a barra de reprodução](docs/biblioteca.png) | ![Player com as letras fechadas](docs/player-capa.png) |

![Letras sincronizadas durante a reprodução no navegador](docs/player-letras.png)

![Página inicial no aplicativo Heard para Windows](docs/app-windows.png)

[Last.fm](docs/integracoes.md) tem aba própria para histórico, perfil, curtidas e rankings. Consulte `.env.example` para as variáveis suportadas na web, funções serverless e builds nativos.

Use `bun run dev` para abrir o player localmente ou `bun run build` para gerar o site de produção.

## Desenvolvimento

[Mapa da arquitetura](docs/arquitetura.md) · [Direção visual](docs/design.md) · [Entregas e pendências](docs/estado.md)

Instale Bun 1.4.3 e rode `bun install --frozen-lockfile`, `bun run typecheck`, `bun run lint` e `bun test`. O pacote `packages/core` define modelos do catálogo e regras do SponsorBlock compartilhados entre web e clientes nativos.

## Roadmap

Fundação → biblioteca local e primeira beta Windows/web → streaming de áudio direto e interface translúcida → Now Playing e letras → Last.fm → Discord → automix heurístico → automix com ML → Android → personalização e i18n.

Licença: GPL-3.0-only. Sem telemetria.

## Aplicativos nativos

Consulte [as integrações e controles do sistema](docs/presenca-e-controles.md). A presença via Discord Social SDK (OAuth2 PKCE) está disponível no executável Windows; o Android compila como APK de depuração arm64, sem serviço de áudio em segundo plano ou teste em dispositivo físico.

Windows: o ID pode ser informado em **Ajustes → Discord** ou pré-configurado com `VITE_DISCORD_APPLICATION_ID`. Para gerar o instalador NSIS e o executável portátil, use `bunx tauri build --bundles nsis` e `bunx tauri build --no-bundle` em um host Windows (com `DISCORD_SOCIAL_SDK_ROOT` configurado). O executável sem bundle fica em `src-tauri/target/release/heard.exe`.

Android: `bunx tauri android build --debug --apk --target aarch64 --ci`. A saída local é `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`. APKs de publicação exigem assinatura própria e testes de reprodução no dispositivo.
