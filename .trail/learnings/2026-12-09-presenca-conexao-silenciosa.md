# Reconecte a presença mesmo quando o socket não emitir close
## Decided
Quando o servidor confirmar suporte a respostas de heartbeat, reconecte com a sessão salva após 100 s sem resposta e publique a atividade atual.
## Tried and ruled out
Esperar `close` deixou o Last.fm sem republicação após 110 s de suspensão simulada. Só a conferência por outra conta comprova a exibição no perfil.
