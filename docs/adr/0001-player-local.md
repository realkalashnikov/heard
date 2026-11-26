# 0001 — Reprodução no dispositivo

Aceita. O player recebe bytes pela interface `MusicSource`, começando por arquivos locais. A saída de áudio e o relógio das transições pertencem ao dispositivo. O Discord recebe presença; NodeLink não é uma dependência. Uma fonte de streaming exige avaliação de termos e acesso ao áudio decodificável nas plataformas suportadas.

Usamos TypeScript em workspaces Bun para compartilhar o núcleo entre a UI web e os clientes Tauri. GPL-3.0-only mantém as liberdades de redistribuição nas versões derivadas.
