# Coletar áudio no simulador iOS
No iOS, `tauri::mobile_entry_point` chama `log_stdout`: o Tauri encaminha `stderr` ao OSLog. `simctl launch --console` não recebeu as amostras do teste mesmo com o roteiro visível na tela.
Use o contêiner temporário do pacote de diagnóstico, reinicie o registro a cada fonte e exija sinal após a recarga. Ausência de amostras não mede silêncio.
