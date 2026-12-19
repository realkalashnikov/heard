## Watch out
A beta.2 de Android publicada usa o certificado debug local e versionCode 1000. Verifique assinatura e código crescente antes de publicar; runners efêmeros criam outro certificado e impedem instalação por cima.
O setup-android@v3 tentou instalar `tools` por padrão e falhou. Selecione os pacotes de plataforma explicitamente e mantenha o APK de CI fora dos downloads oficiais.
