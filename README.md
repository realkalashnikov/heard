# Heard

[Abrir o Heard](https://realkalashnikov.github.io/heard/). Busque músicas independentes do Jamendo pelo Openverse, ouça faixas completas e adicione músicas à fila. A busca consulta o Openverse e o áudio é transmitido pelo provedor. Também é possível importar arquivos sem enviá-los a um servidor. A fila dura até fechar ou recarregar a página.

![Busca por piano no catálogo, resultados com artista e licença, e controles de reprodução](docs/descobrir.png)

Use `bun run dev` para abrir o player localmente ou `bun run build` para gerar o site de produção.

## Desenvolvimento

Instale Bun 1.4.3 e rode `bun install --frozen-lockfile`, `bun run typecheck`, `bun run lint` e `bun test`. O pacote `packages/core` define como o player recebe uma faixa de um provedor.

## Roadmap

Fundação → biblioteca local e primeira beta Windows/web → transições → Now Playing → letras → Last.fm → Discord → automix heurístico → automix com ML → Android → personalização e i18n.

Licença: GPL-3.0-only. Sem telemetria.
