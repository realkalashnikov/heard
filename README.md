# Heard

[Abrir a Sala de escuta](https://realkalashnikov.github.io/heard/). Ouça três estudos eletrônicos originais ou importe áudio do dispositivo. Os arquivos permanecem no navegador e a fila dura até fechar ou recarregar a página.

![Sala de escuta do Heard com a coleção Estudos de luz e os controles de reprodução](docs/sala-de-escuta.png)

Use `bun run dev` para abrir o player localmente ou `bun run build` para gerar o site de produção.

## Desenvolvimento

Instale Bun 1.4.3 e rode `bun install --frozen-lockfile`, `bun run typecheck`, `bun run lint` e `bun test`. O pacote `packages/core` define como o player recebe uma faixa de um provedor.

## Roadmap

Fundação → biblioteca local e primeira beta Windows/web → transições → Now Playing → letras → Last.fm → Discord → automix heurístico → automix com ML → Android → personalização e i18n.

Licença: GPL-3.0-only. Sem telemetria.
