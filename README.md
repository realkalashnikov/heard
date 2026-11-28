# Heard

[Abrir o Heard](https://realkalashnikov-heard.vercel.app/) · [GitHub Pages](https://realkalashnikov.github.io/heard/). Busque músicas, artistas e álbuns no YouTube Music, navegue pelas estantes da página inicial e ouça áudio direto e sem anúncios pelo reprodutor em segundo plano. A disponibilidade de reprodução depende do YouTube e da região.

Favoritas e arquivos importados ficam no dispositivo entre sessões. Inclui fila com ordem aleatória e repetição, letras sincronizadas clicáveis via LRCLIB, salto configurável de segmentos da comunidade via SponsorBlock, temas claro e escuro translúcidos e fundo dinâmico com as cores da capa em **Tocando agora**.

[Configurar Last.fm](docs/integracoes.md): autorização, scrobbles com fila offline, curtidas e histórico em **Ajustes**. Consulte `.env.example` para todas as variáveis suportadas na web, funções serverless e builds nativos.

Use `bun run dev` para abrir o player localmente ou `bun run build` para gerar o site de produção.

## Desenvolvimento

Instale Bun 1.4.3 e rode `bun install --frozen-lockfile`, `bun run typecheck`, `bun run lint` e `bun test`. O pacote `packages/core` define modelos do catálogo e regras do SponsorBlock compartilhados entre web e clientes nativos.

## Roadmap

Fundação → biblioteca local e primeira beta Windows/web → streaming de áudio direto e interface translúcida → Now Playing e letras → Last.fm → Discord → automix heurístico → automix com ML → Android → personalização e i18n.

Licença: GPL-3.0-only. Sem telemetria.

## Aplicativos nativos

Consulte [as integrações e controles do sistema](docs/presenca-e-controles.md). A presença via Discord Social SDK (OAuth2 PKCE) está disponível no executável Windows; o Android compila como APK de depuração arm64, sem serviço de áudio em segundo plano ou teste em dispositivo físico.

Windows: o ID pode ser informado em **Ajustes → Discord** ou pré-configurado com `VITE_DISCORD_APPLICATION_ID`. Para gerar o instalador NSIS e o executável portátil, use `bunx tauri build --bundles nsis` e `bunx tauri build --no-bundle` em um host Windows (com `DISCORD_SOCIAL_SDK_ROOT` configurado). O executável sem bundle fica em `src-tauri/target/release/heard.exe`.

Android: `bunx tauri android build --debug --apk --target aarch64 --ci`. A saída local é `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`. APKs de publicação exigem assinatura própria e testes de reprodução no dispositivo.
