# 0001 — Reprodução no dispositivo

Aceita. O player recebe bytes pela interface `MusicSource`, começando por arquivos locais. A saída de áudio e o relógio das transições pertencem ao dispositivo. O Discord recebe presença; NodeLink não é uma dependência. Uma fonte de streaming exige avaliação de termos e acesso ao áudio decodificável nas plataformas suportadas.

Usamos TypeScript em workspaces Bun para compartilhar o núcleo entre a UI web e os clientes Tauri. GPL-3.0-only mantém as liberdades de redistribuição nas versões derivadas.

Se o relógio do elemento não avançar por três segundos de observações contínuas, com a reprodução solicitada, o grafo de efeitos em execução e pelo menos um segundo já em buffer, o transporte tenta a saída direta. Usa um novo elemento, pois um elemento ligado a `MediaElementAudioSourceNode` não volta à saída direta com `disconnect()`. A recuperação guarda a chave, posição e intenção da ocorrência. Pausa, busca pela régua, falta de buffer e interrupção do temporizador descartam a observação. A preferência geral de transição permanece intacta.
