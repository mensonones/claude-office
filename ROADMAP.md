# Roadmap

O que já existe e para onde o Claude Office vai. A ordem segue o que cada passo destrava:
primeiro controle e segurança, depois visibilidade do trabalho, depois agentes colaborando.

## Onde estamos

As Fases 1 a 3 estão concluídas. A Fase 3 inclui resumo Git, diff por arquivo, atalhos para o editor e a pasta, medidor de uso e notificações.

A Fase 4 está concluída. O escritório tem encaminhamento entre agentes, ferramentas MCP, quadro de tarefas por sala e revisão opcional do diff ao terminar uma tarefa. A Fase 5 também está concluída, com paletas por repositório, luz e som ambiente e uma linha do tempo da aba.

## Base
- [x] Mapa 2D em Canvas: uma sala por worktree/pasta, personagens por sessão e subagente
- [x] Leitura ao vivo dos transcripts do Claude Code (`~/.claude/projects`)
- [x] Estações por tipo de ferramenta (estante, mesa, rack, janela, quadro, reunião, sofá)
- [x] Hooks opcionais para "esperando você" e fim de turno
- [x] Escolher quais salas aparecem (automático, fixar, esconder, por repo)
- [x] Mapa se ajusta à tela (colunas conforme o formato, legenda e painel recolhíveis)
- [x] Sprites CC0 da Kenney com arte em código como reserva

### Fase 1: agentes do próprio mapa
- [x] Fixar pastas como salas, sem precisar de sessão aberta
- [x] Iniciar agente numa sala (`claude -p` em stream-json, com o seu login)
- [x] Conversar, interromper (Parar) e retomar depois de fechar ou reiniciar
- [x] Texto aparecendo ao vivo nos balões dos agentes do mapa e indicação de atividade de raciocínio

### Passo 0: proteger o que existe
- [x] Repositório git e GitHub
- [x] Desenho econômico com o mapa parado (8 quadros por segundo em vez de 60)
- [x] Limite de agentes abertos ao mesmo tempo (`CLAUDE_OFFICE_MAX_AGENTS`)
- [x] Testes automáticos (`node:test`) para leitura de transcripts e controle de agentes, com o claude falso
- [x] Iniciar junto com o Windows (opcional, via Agendador de Tarefas)

## Fase 2: controle completo pelo mapa
- [x] Aprovar permissões no mapa: Permitir, Permitir nesta sessão, Negar
- [x] Nova sala = nova worktree: cria a worktree (`git worktree add -b`) e já pode pôr um agente dentro
- [x] Remover a sala/worktree pelo mapa (só quando estiver limpa e sem agente conectado)
- [x] Juntar a worktree na branch principal pelo mapa (prévia antes; em conflito, desfaz e pode pedir ao agente da sala)
- [x] "Continuar no mapa" para sessões do app ou terminal (`--fork-session`, sem tocar na original)

## Fase 3: ver o resultado do trabalho
- [x] Git por sala: arquivos alterados, linhas a mais e a menos, commits à frente/atrás da principal
- [x] Abrir a sala no VS Code ou no gerenciador de arquivos
- [x] Medidor de uso do plano (janelas de 5 h e semanal), vindo do CLI
- [x] Notificações do sistema quando um agente termina ou espera você (com o mapa fora de foco)
- [x] Ver o diff por arquivo no mapa, com visões separadas para alterações locais e commits da sala

## Fase 4: agentes colaborando
- [x] Encaminhar mensagens e pedidos de revisão entre agentes pelo painel, com confirmação do usuário
- [x] MCP do escritório lista colegas e cria mensagens e pedidos de revisão para aprovação
- [x] Quadro de tarefas com fila persistente por sala e execução por agentes disponíveis
- [x] Revisão automática opcional do diff por outro agente ao terminar uma tarefa do quadro

## Fase 5: visual e experiência
- [x] Redesign Wayfind noturno, com layout responsivo, foco visível e ajustes de enquadramento
- [x] Mais variedade de personagens e salas com tema por repositório
- [x] Luz conforme o horário local e som ambiente opcional
- [x] Linha do tempo da aba com reprodução acelerada de até oito horas

## Fase 6: integração entre salas
- [x] Ensaio de duas worktrees sobre a base local, com conflitos, teste opcional e aviso quando os commits mudam
- [x] Cartão por tarefa com diff, parecer e evidência de teste vinculada ao commit
- [x] Dependências visíveis entre salas, fila suspensa até liberação e encaminhamento de contexto

## Estabilização
- [x] Fila de turnos por sessão e teste de regressão para mensagens concorrentes
- [x] Painel Precisa de você com atalhos para as pendências da equipe
- [x] Diff histórico vinculado ao teste do cartão de entrega
- [x] Medição com 5, 20 e 50 salas e redução do trabalho ocioso do Git e do mapa
