# 0005 — Assinatura e escuta real no Last.fm

O servidor assina operações permitidas; a sessão externa é criptografada antes de chegar ao navegador. O contador usa a posição efetiva do player e o tempo decorrido, desconsiderando saltos e pausas. Scrobbles elegíveis são gravados no IndexedDB por conta e enviados em ordem, em lotes de até 50.
