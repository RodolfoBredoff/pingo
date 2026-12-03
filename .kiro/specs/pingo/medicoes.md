# Medições do piloto

Números colhidos no aparelho de teste (Redmi Note 11, Android 13). Sem conteúdo de mensagens. Alimentam o limite do plano gratuito e a escolha de modelos (design.md, Apêndice A: "a medir no piloto"). Valores em dólares, como o OpenRouter cobra.

## Custo por chamada de IA (27/11/2026)

Fonte: tabela `usage` do aparelho. Dados brutos locais em `.collected/2026-11-27/usage.csv` (fora do Git).

| Tipo | Modelo | Chamadas | Tokens de entrada (média) | Tokens de saída (média) | Custo médio |
|---|---|---|---|---|---|
| Texto | `openai/gpt-oss-120b` | 5 | 937 | 480 | US$ 0,000107 |
| Imagem (print) | `google/gemini-2.5-flash-lite` | 1 | 1.130 | 150 | US$ 0,000173 |
| PDF (capítulo de livro, longo) | `openai/gpt-5-nano` | 1 | **70.058** | 334 | **US$ 0,003636** |
| Áudio | | 0 | | | ainda não testado |

Total do dia: US$ 0,004343 em 7 chamadas.

**Leituras e cuidados**

- Texto fica perto de US$ 0,0001 por extração. As três últimas (mensagens curtas) custaram entre US$ 0,000044 e US$ 0,000056. Com a média de 937 tokens, mil extrações de texto custam cerca de US$ 0,11.
- **O PDF custou cerca de 34 vezes o texto** e gerou três cartões com confiança 0,1 a 0,2 e "quando" faltando. Era um capítulo de livro, não um recado. Pontos a tratar na Fase 8: limite de páginas, aviso antes de enviar um PDF grande, e uma checagem prévia do tipo "isto parece um recado ou compromisso?" para não gastar tokens (e não poluir a agenda) com documentos longos.
- Uma única amostra por tipo. Não fixar limite do plano gratuito com isso: precisamos de mais PDFs de tamanho normal (convite, aviso da escola de 1 a 2 páginas), fotos e áudios.
- O teto diário de US$ 0,25 e o mensal de US$ 4 (Ajustes) seguram um PDF grande por engano, mas não impedem vários seguidos num dia.

## Cobertura dos testes de 27/11/2026 à noite

| Teste | Resultado |
|---|---|
| Anexar imagem pelo clipe do app | OK: chamada de visão, cartão criado |
| Anexar PDF pelo clipe do app | OK, mas caro e com cartões de baixa confiança (ver acima) |
| Mensagens de texto digitadas | OK: três extrações, itens confirmados pelo dono |
| Compartilhar foto, PDF ou áudio **pelo menu do sistema** | **Não testado**: nenhuma linha `[share]` e nenhum intent `SEND` no log. Os anexos vieram do clipe do app |
| Compartilhar com o app fechado | Não testado |
| Áudio (qualquer caminho) | Não testado |
| Quedas ou ANR | Nenhuma (o único "has died" é do reinício do aparelho) |

O Pingo aparece como destino de Compartilhar para `text/plain`, `image/jpeg`, `application/pdf`, `audio/ogg` e `audio/mpeg` (conferido com `pm query-activities`).

## Estado do aparelho

- Pingo fora da lista de exceções do Doze (esperado; o alarme usa `setAndAllowWhileIdle`). MIUI V816. Sem "economia de bateria" global ligada.
- Alarmes sobreviveram a reinício (teste 6.3) e entregam em poucos minutos do horário.

## Extrator por regras, sem IA (02/12/2026)

Nota em casos de texto, sem rede e sem custo (`pnpm --filter @pingo/core local:eval`). **Só a primeira execução cega de cada lote mede o desempenho real**; depois disso as regras foram ajustadas olhando as falhas.

| Lote | Casos | Primeira execução (cega) | Depois dos ajustes |
|---|---|---|---|
| Conjunto original (`messages.json`, texto) | 35 | 29 de 35 (83%), já com as regras escritas olhando esses casos | 35 de 35 |
| `messages-holdout.json` (inéditos) | 24 | **15 de 24 (62%)** | 24 de 24 (contaminado) |
| `messages-holdout2.json` (inéditos, informais) | 24 | **21 de 24 (87,5%)** | 24 de 24 (contaminado) |
| `messages-holdout3.json` (lembretes pessoais: "quero lembrar de…", "preciso…", "me lembra de…"), escrito depois de uma frase real digitada no Samsung S24 | 12 | **2 de 12 (17%)** | 12 de 12 (contaminado) |
| `messages-holdout4.json` (listas sob cabeçalho "Lista para…:", "Sugestão para comprar:"), escrito depois de um texto real colado no Samsung S24 | 6 | **2 de 6 (33%)** | 6 de 6 (contaminado) |
| `messages-holdout5.json` (convites com emoji, linha 📍 e link, escritos depois de um convite real colado do WhatsApp no Samsung S24) | 8 | **1 de 8 (12,5%)** | 8 de 8 (contaminado) |
| `messages-holdout6.json` (convites "em linhas": título, slogan, data, hora, lugar e endereço, um por linha), escrito depois de um convite real do Samsung S24 | 6 | **0 de 6 (0%)** | 6 de 6 (contaminado) |

**Leitura honesta:** o número que vale é o de casos nunca vistos, entre 62% e 87%. Os lotes servem para achar falhas, não para provar 100%. Para medir de novo, escrever um terceiro lote **antes** de olhar o resultado. Erros típicos da primeira rodada: "14 horas", várias datas numa frase, "até" como prazo, endereço com "Av.", evento só com hora, mensagem remarcada, felicitações e frases no passado.

Comparação com IA (mesmo conjunto, só os 7 casos de conversa): `gemini-2.5-flash-lite` 7/7, `gpt-oss-120b` 6/7, custo US$ 0,0019. Texto simples custa cerca de US$ 0,0001 por chamada com IA; por regras, zero.

**Achado no aparelho (02/12/2026, Samsung Galaxy S24, Android 17, sem IA e sem chave):** a frase real "Quero lembrar de mandar mensagem para o Fred" gerou o cartão certo (tarefa, sem data), mas com o título "Quero lembrar de mandar mensagem para o Fred" em vez de "Mandar mensagem para o Fred". Os lotes 1 a 2 não tinham esse estilo de frase, e a nota cega do lote 3 (17%) mostra o tamanho do buraco: tipo e data quase sempre certos, título não. Correção geral: tirar a "moldura" pessoal ("quero lembrar de", "preciso", "tenho que", "me lembra de", "não esquecer de"), tratar "pagar" como pagamento mesmo com palavra de evento e aceitar tarefa sem data com palavra de evento ("marcar dentista"). O fluxo completo (cartão, Editar com "Mandar mensagem às 08:00 amanhã", Confirmar, aviso agendado, Feito) funcionou sem nenhuma chamada de IA (`usage` vazio).

**Lição:** a primeira nota cega de um estilo novo costuma ser baixa. Antes de confiar no extrator por regras, precisamos de frases reais do dono, não só inventadas por mim. Cada frase real digitada no aparelho vira um caso do próximo lote cego.

**Segundo achado no aparelho (02/12/2026):** um texto de 14 linhas ("Sugestão para comprar:" + itens + uma explicação) virou a tarefa "Sugestão para comprar", mas os itens se perderam e o resumo ficou com a frase explicativa. Correção: cabeçalho com ":" seguido de itens curtos é uma lista (título = cabeçalho, itens = resumo; prazo logo depois, como "até segunda", vale para a lista). Lista de verbos ("ligar…", "pagar…") continua sendo uma tarefa por linha. Nota cega do lote: 2 de 6. **Padrão:** os dois buracos que apareceram no aparelho (título de lembrete pessoal e lista) vieram do uso real, não dos meus casos inventados.

**Terceiro achado no aparelho (02/12/2026): "Colar do WhatsApp" funcionou** (a leitura da área de transferência rodou, o cartão saiu, sem IA e sem custo). Um convite real de aniversário (com emoji, linha 📍 e link) saiu com título "Passando para lembrar que nossa comemoração será neste" e sem local. Nota cega do estilo: 1 de 8. Correção geral: abertura de aviso ("passando para lembrar que", "lembrando que", "venho lembrar que") e posse ("nosso", "meu") saem do título; emoji saem do texto; links são ignorados; linha "📍 Local" completa os itens da mesma mensagem; frase seguinte só com hora ou local completa o item anterior ("chegar às 19h no bar do Zé"). **Quatro lotes cegos seguidos (17%, 33%, 12,5%) mostram que a precisão sobre texto real de WhatsApp só sobe com frases reais**: cada texto colado pelo dono entra como caso do próximo lote.

**Quarto achado no aparelho (03/12/2026):** um convite real colado (uma informação por linha) saiu em **dois itens**, com título "Compromisso" e o local cortado. Nota cega do estilo: 0 de 6. Correção: `local/invite.ts` lê o bloco como **um** evento (título, data, hora, e nome do lugar com endereço), "Niver" vira "Aniversário", cabeçalho de lista sem ":" ("Lista de materiais") também vale, e no ajuste uma frase curta sem data, hora ou local ("Aniversário do Fred") troca o título. Imagem sem IA: duas imagens compartilhadas receberam a resposta "preciso da IA" (comportamento esperado), sem custo e sem queda.
