# Heard

[Abrir o Heard](https://realkalashnikov-heard.vercel.app/) · [GitHub Pages](https://realkalashnikov.github.io/heard/). Busque músicas, artistas e álbuns no YouTube Music, abra um álbum e toque pelo player oficial do YouTube. Para começar, experimente **folded** ou qualquer outra busca. A disponibilidade de reprodução depende do YouTube e da região.

Favoritas e arquivos importados ficam no dispositivo entre sessões. Há fila, letras via LRCLIB, temas claro e escuro e fundo opcional com as cores da capa. A fila de reprodução dura uma sessão.

![Busca real por Folded e player incorporado da gravação da Kehlani](docs/heard-desktop.png)

[Tocando agora no celular](docs/heard-mobile.png)

[Configurar Last.fm](docs/integracoes.md): autorização, scrobbles com fila offline, curtidas e histórico em **Ajustes**.

Use `bun run dev` para abrir o player localmente ou `bun run build` para gerar o site de produção.

## Desenvolvimento

Instale Bun 1.4.3 e rode `bun install --frozen-lockfile`, `bun run typecheck`, `bun run lint` e `bun test`. O pacote `packages/core` define como o player recebe uma faixa de um provedor.

## Roadmap

Fundação → biblioteca local e primeira beta Windows/web → transições → Now Playing → letras → Last.fm → Discord → automix heurístico → automix com ML → Android → personalização e i18n.

Licença: GPL-3.0-only. Sem telemetria.

## Aplicativos nativos

Consulte [as integrações e controles do sistema](docs/presenca-e-controles.md). Discord RPC está disponível no executável Windows; o Android compila como APK de depuração arm64, sem serviço de áudio em segundo plano ou teste em dispositivo físico.

Windows: o ID pode ser informado em **Ajustes → Discord** ou pré-configurado com `VITE_DISCORD_APPLICATION_ID`. Para gerar o instalador NSIS e o executável portátil, use `bunx tauri build --bundles nsis` e `bunx tauri build --no-bundle` em um host Windows. O executável sem bundle fica em `src-tauri/target/release/heard.exe`.

Android: `bunx tauri android build --debug --apk --target aarch64 --ci`. A saída local é `src-tauri/gen/android/app/build/outputs/apk/universal/debug/app-universal-debug.apk`. APKs de publicação exigem assinatura própria e testes de reprodução no dispositivo.
