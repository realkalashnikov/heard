# Verificar o SDK Android no APK instalado
## Decided
Ao usar `c++_static` no NDK, vincule também `c++abi` e valide símbolos no link com `-Wl,-z,defs`.
## Tried and ruled out
Assinatura e build aprovados não detectaram a falha ao abrir: faltava a RTTI de `std::length_error`. Após o vínculo, o mesmo alvo abriu a frio e tocou a faixa.
