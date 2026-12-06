# 0004 — Uma linguagem translúcida para todas as telas

**Decisão histórica.** Para a composição atual do player e das letras, prevalece [Design](../design.md).

A primeira versão distribuía Inter Variable (OFL) e Phosphor (MIT). A interface atual usa fontes de sistema, priorizando SF Pro onde disponível, e SVGs próprios (`web/icons.tsx`). A aparência mantém a capa como elemento principal, superfícies de vidro fosco (`backdrop-filter`), barra lateral retrátil e cápsula flutuante do reprodutor.

As mesmas variáveis semânticas governam os temas claro e escuro, a navegação compacta no celular e a de desktop. Um brilho ambiente sutil acompanha a cor predominante da capa em execução, enquanto **Tocando agora** usa uma grade animada extraída da capa (`MeshBackdrop`) sobre base escura legível, com opção de desativar nos ajustes.
