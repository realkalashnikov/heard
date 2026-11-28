# 0004 — Uma linguagem translúcida para todas as telas

**Decisão histórica.** Para a composição atual do player e das letras, prevalece [Design](../design.md).

Inter Variable (OFL) e Phosphor (MIT), distribuídos pelo app. A aparência prioriza a capa como elemento principal, superfícies translúcidas em vidro fosco (`backdrop-filter`), controles flutuantes (barra lateral retrátil, barra de busca e cápsula do reprodutor) e tipografia hierárquica com ícones preenchidos na seleção.

As mesmas variáveis semânticas governam os temas claro e escuro, a navegação compacta no celular e a de desktop. Um brilho ambiente sutil acompanha a cor predominante da capa em execução, enquanto **Tocando agora** usa uma grade animada extraída da capa (`MeshBackdrop`) sobre base escura legível, com opção de desativar nos ajustes.
