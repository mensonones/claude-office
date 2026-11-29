# Claude Office

Cada worktree é uma sala. Acompanhe agentes do Claude Code em um escritório 2D em pixel art e revise e teste as mudanças antes do merge. As salas também podem representar pastas de projeto.

O Claude Office roda localmente com Node.js e Canvas 2D, sem dependências npm. A interface Wayfind noturna adapta o mapa à janela e posiciona o painel de agentes abaixo do mapa em telas estreitas.

![Claude Office em modo demonstração: quatro salas em pixel art com os logos da stack nas placas, a rádio tocando e um agente pedindo permissão, com a lista de agentes ao lado](docs/screenshots/escritorio.png)

*Modo demonstração com projetos e sessões fictícios.*

## O que dá para fazer

- **Acompanhar o trabalho** no mapa, com agentes, subagentes, balões de atividade e histórico por sessão.
- **Controlar agentes pelo navegador**, com conversa, interrupção, retomada e aprovação de ferramentas. Sessões externas podem continuar como cópias.
- **Resolver pendências** em **Precisa de você**, com permissões, mensagens para aprovar, entregas e problemas do último ensaio desta aba.
- **Gerenciar worktrees do Git**, criar salas, consultar mudanças por arquivo e revisar uma prévia antes do merge.
- **Distribuir tarefas e pedir revisão**, com fila por sala, revisor opcional e uma caixa de entrada para mensagens e pedidos entre agentes.
- **Personalizar o escritório**, com luz por horário, rádio lo-fi, layout adaptável e uma linha do tempo para rever a atividade.

## Início rápido

Você precisa de **Node.js 24** e um navegador. Use **Git** para criar e juntar worktrees. Para iniciar agentes pelo mapa, instale o **Claude Code CLI** e faça login nele.

```sh
git clone https://github.com/mensonones/claude-office.git
cd claude-office
npm run demo
```

Abra [localhost:4317](http://localhost:4317/). A demonstração usa sessões simuladas e funciona sem login no Claude Code. Use o modo real para criar agentes, gerenciar worktrees ou usar o quadro de tarefas.

Para acompanhar suas sessões, encerre a demonstração e rode:

```sh
npm start
```

O servidor procura sessões recentes em `~/.claude/projects`. Abra ou continue uma sessão do Claude Code para vê-la aparecer. O servidor escuta em `127.0.0.1`.

> Se aparecer **Rota desconhecida** após atualizar o projeto, encerre o servidor Node anterior e rode `npm start` novamente. Recarregar a página atualiza a interface, mas o processo antigo continua usando as rotas que carregou quando iniciou.

## Usar o escritório

| Quero… | Onde agir |
| --- | --- |
| Acompanhar uma sessão | Clique no personagem ou no nome do agente para abrir o histórico. Use o controle de câmera no painel para segui-lo. |
| Escolher as salas do mapa | Clique em **Salas** na barra do topo (ou abra a seção **Salas** do painel) e marque worktrees ou repositórios. Ative **Mostrar worktrees sem agente** para incluir salas vazias dos repositórios descobertos. As escolhas ficam no navegador. |
| Trazer outra pasta ou worktree | Em **Salas**, a lista **Outras pastas do Claude Code** mostra cada pasta em que o Claude Code já rodou (do `~/.claude.json` e das conversas em `~/.claude/projects`) e as worktrees git desses repositórios. **Mostrar** fixa a pasta como sala, sem digitar o caminho. |
| Ajustar a visualização | Arraste o mapa para mover a câmera e use a roda para dar zoom. **Enquadrar** ajusta o mapa inteiro ao espaço disponível. **Legenda** e **Painel** liberam espaço. |
| Ver o resultado do trabalho | Consulte o resumo Git de cada sala para ver arquivos alterados, linhas e commits à frente ou atrás. **Ver diff** separa as mudanças locais dos commits da sala. **VS Code** e **Pasta** abrem a worktree correspondente. |
| Receber avisos | Ative o sino e conceda permissão ao navegador. Com o mapa fora de foco, ele pode avisar quando um agente termina ou precisa de você. |

A legenda associa as estações às ações. A estante indica leitura, a mesa indica edição, o rack indica comandos e a mesa de reunião indica interação com subagentes. O marcador âmbar sinaliza que um agente está esperando você.

Agentes de segurança viram **vigias**: quepe, distintivo e um escudo acima da cabeça e, enquanto trabalham, uma lanterna que varre a sala. No painel, o quadradinho de cor vira um escudo e aparece a etiqueta **segurança**. O mapa reconhece o vigia pelo tipo do subagente (como `argus:argus-security`) ou por palavras como *security*, *segurança*, *appsec* e *pentest* no nome.

### Ambiente e linha do tempo

<p>
  <img src="docs/screenshots/celular.png" width="220" alt="Mapa em uma tela de celular, com a legenda e a lista de salas abaixo">
  <img src="docs/screenshots/radio.png" width="400" alt="Janela da rádio do escritório tocando Hotmix LoFi, com seletor de estação e volume">
</p>

Cada repositório recebe uma paleta compartilhada pelas suas salas. O escritório muda de luz conforme o relógio local. Use **Rádio** para tocar Hotmix LoFi, ChillSynth FM ou um stream de áudio HTTPS próprio. A rádio conecta ao selecionar uma estação. A estação e o volume ficam salvos no navegador. Use **Tocar** para ouvir a estação salva ao abrir a página ou reconectar depois de parar. A rádio continua tocando ao fechar o painel ou trocar de aba. Enquanto toca, o botão mostra a estação em azul, e um radinho em cima da estante de cada sala solta notas.

**Linha do tempo** registra a posição e a atividade dos agentes a cada cinco segundos, por até oito horas enquanto a aba fica aberta. Arraste o cursor para escolher um momento ou reproduza em 30×, 120× ou 300×. A gravação fica em memória e é descartada ao recarregar a página.

### Iniciar um agente ou continuar uma conversa

Faça login uma vez no CLI com `claude auth login`. Depois, em **Salas**, clique em **Mostrar** numa das pastas que o Claude Code já conhece, ou use **Adicionar pasta como sala** para fixar outro projeto. Na sala, clique em **+ agente**, escreva a primeira tarefa e escolha as permissões.

| Modo | Comportamento |
| --- | --- |
| **Aceitar edições** | O agente pode editar arquivos. Comandos que exigem aprovação aparecem no painel. |
| **Perguntar** | O painel recebe pedidos de aprovação para edições e comandos conforme as regras do CLI. |
| **Automático** | O Claude Code avalia as ações e encaminha os casos que precisam da sua decisão. |
| **Só planejar** | O agente lê e propõe um plano. |

O agente do mapa é o mesmo `claude` do terminal, com o seu login e as suas configurações: carrega os plugins ativos, as skills, os subagentes e os seus servidores MCP. Para chamar um deles, digite `/` no começo da tarefa ou da mensagem. Aparece um menu com os comandos que o Claude Code oferece naquela pasta, como `/argus:review` e as suas skills, cada um com a descrição. Depois dos comandos vêm os subagentes, como `argus:argus-security`; escolher um escreve "Use o subagente argus:argus-security para " e você completa o pedido. Filtre digitando, use as setas e escolha com **Enter** ou **Tab**; **Esc** fecha o menu. Para montar a lista, o servidor abre o `claude` na pasta só para perguntar os comandos, sem mandar nada ao modelo e sem gravar sessão, e guarda a resposta por 10 minutos. Plugins instalados depois aparecem quando a lista expira ou quando o servidor reinicia.

<p align="center">
  <img src="docs/screenshots/comandos.png" width="420" alt="Janela Novo agente com /argus digitado e o menu listando os comandos do plugin Argus, cada um com a descrição">
</p>

No painel, **Enter** envia uma mensagem e **Parar** interrompe o turno atual. Quando você envia mensagens seguidas, a sessão processa uma por vez. Se o processo encerrar, a fila em memória é descartada. Quando chega um pedido de permissão, escolha **Permitir**, **Permitir nesta sessão** (quando disponível) ou **Negar**. A permissão para a sessão vale enquanto o processo estiver aberto.

Sessões abertas no app ou no terminal aparecem para acompanhamento. Para conversar com uma delas pelo painel, use **Continuar no mapa**. O Claude Code cria outra sessão com o histórico existente e um ID novo, preservando a original. Depois disso, o que você enviar para a sessão original vai para essa cópia, que guarda a conversa que você teve com ela; o painel avisa e oferece **Ir para a cópia**. Para começar outra cópia do zero, marque **criar uma cópia nova em vez disso**. As cópias seguintes ganham um número ("· mapa 2"). Cada cópia carrega o histórico inteiro da sessão original; para uma tarefa nova, **+ agente** começa uma sessão limpa e gasta menos.

Após 15 minutos de inatividade ou um reinício do servidor, o agente fica retomável. Enviar outra mensagem reabre a sessão. O padrão é de até quatro processos gerenciados simultâneos. Se precisar de outra vaga, o servidor fecha o processo ocioso mais antigo.

### Encaminhar uma mensagem para outro agente

Abra o painel de uma sessão e clique em **Enviar a outro agente**. Escolha um agente disponível do mapa, selecione **Mensagem** ou **Pedido de revisão** e escreva o que ele precisa saber. O envio inclui o nome da sessão de origem e a sala, além da branch quando disponível. A resposta aparece no painel do destinatário. Use o campo de texto para indicar os arquivos ou commits que ele deve revisar.

### Quadro de tarefas e revisão

Abra **Tarefas** no topo. Escolha a sala, descreva a tarefa e adicione à fila. Um agente conectado e livre naquela sala recebe a próxima tarefa. O quadro acompanha o turno e sinaliza falhas ou interrupções para você decidir se deseja recolocar a tarefa na fila. A fila é salva em `data/tasks.json`.

Marque **Revisar com outro agente ao terminar** para iniciar uma revisão opcional em modo **Só planejar** depois de um turno bem-sucedido. O revisor recebe um resumo da tarefa e as alterações Git disponíveis da sala. O parecer aparece no quadro. A revisão precisa de uma vaga para iniciar outro processo do Claude Code. Quando o diff é grande demais, o quadro informa que a revisão foi pulada.

Os agentes do mapa recebem as ferramentas MCP `listar_colegas`, `enviar_mensagem` e `pedir_revisao`. Mensagens e pedidos gerados por agentes chegam em **Tarefas → Mensagens dos agentes**. Você pode aprovar o envio ou dispensar o pedido. Pedidos pendentes ficam em memória e expiram em uma hora.

### Revisar alterações da sala

**Ver diff** abre os arquivos alterados para leitura. **Alterações locais** separa o que está preparado para commit do que ainda está fora dele. Arquivos novos aparecem pelo nome. **Commits** compara a worktree com a branch da pasta principal, ou a pasta principal com seu upstream. Abra o arquivo na lista para ver as linhas adicionadas e removidas.

### Stack de cada sala

O servidor olha os arquivos de projeto na raiz de cada sala (`package.json`, `Cargo.toml`, `go.mod`, `pyproject.toml`, `Gemfile`, `pom.xml`, `composer.json`, `pubspec.yaml`, `Dockerfile` e outros) e mostra até quatro tecnologias, os frameworks antes da linguagem. Os logos aparecem ao lado do nome da sala na placa do mapa e no painel, e a tecnologia principal vira um pôster na parede da sala, na cor da marca. A detecção roda quando a sala aparece e a cada 2 minutos.

Em monorepos, a sala junta a stack de cada projeto. Primeiro valem os workspaces declarados (`workspaces` do `package.json`, `pnpm-workspace.yaml`, `lerna.json`, `[workspace]` do `Cargo.toml` e `go.work`). Sem eles, o servidor procura projetos até dois níveis abaixo da raiz, como `src/`, `web/admin/` ou `sdks/rust/`, e pula `node_modules`, saídas de build, testes, exemplos e documentação. O que está mais perto da raiz pesa mais na ordem. A placa mostra quatro logos e "+N" para o resto; o painel mostra até seis e "N projetos", com a stack de cada pasta na dica.

### Trabalhar com worktrees

- **Nova sala** cria uma branch e uma worktree a partir da sala de origem. A pasta fica ao lado do repositório, em um diretório como `loja-worktrees/feat-pagamento`. Preencha a tarefa se quiser iniciar um agente na sala nova.
- **Juntar** mostra uma prévia dos commits e arquivos antes de integrar a worktree à branch aberta na pasta principal do repositório. A operação exige pastas limpas e recua em caso de conflito. A janela mostra os arquivos em conflito.
- **Remover**, na seção **Salas**, remove uma worktree limpa e sem agente conectado. A branch fica disponível no Git.

## Integração e entrega

- **Ensaiar** combina duas salas do mesmo repositório, na ordem escolhida, sobre o commit atual da pasta principal. O painel mostra os commits usados, conflitos e alterações locais que ficaram de fora. Se um commit mudar, o resultado fica desatualizado. A simulação preserva a branch, o índice e os arquivos das salas.
- **Rodar npm test** no ensaio verifica o resultado combinado numa worktree temporária. O comando usa os scripts do repositório, exige confirmação e tem limite de 60 segundos. A verificação não instala dependências automaticamente. Em caso de falha, você pode encaminhar o resultado a um agente de uma das salas.
- **Cartão de entrega**, no quadro de tarefas, mostra separadamente a conclusão do turno, o resultado do teste e o parecer. Use **Ver diff atual** para ver a sala de agora e **Ver diff testado** para abrir a comparação registrada no teste. Testes antigos precisam ser refeitos para registrar a base. A revisão ganha associação a um commit quando a sala estava limpa na captura do diff. Novos commits ou alterações locais deixam a evidência anterior desatualizada.
- **Dependências** liga a sala que espera à sala que precisa entregar. O mapa mostra essas ligações quando as duas estão visíveis. A fila da sala que espera fica suspensa até você liberar a dependência. Registre a entrega, encaminhe o contexto a um agente disponível se quiser e libere a fila quando estiver pronto. As dependências ficam em `data/dependencies.json`.

### Exemplo com duas salas

1. Uma sala de backend altera o contrato de uma API. Outra prepara a tela que consome esse contrato.
2. Depois dos commits, selecione as duas em **Ensaiar** e marque **Rodar npm test**. O ensaio pode mostrar falhas de integração mesmo quando o Git junta os commits sem conflito.
3. Abra **Precisa de você** para retomar a falha e encaminhar o resultado ao agente responsável. Antes de juntar, consulte o **Cartão de entrega** para ver qual versão foi testada.

## Configuração

Passe as opções ao Node via npm:

```sh
npm start -- --port 4320 --hours 8
```

| Opção | Variável de ambiente | Padrão |
| --- | --- | --- |
| `--port` | `CLAUDE_OFFICE_PORT` | `4317` |
| `--hours` | `CLAUDE_OFFICE_HOURS` | `3` horas de histórico recente |
| `--projects` | `CLAUDE_OFFICE_PROJECTS` | `~/.claude/projects` |
| `--data` | `CLAUDE_OFFICE_DATA` | `data/` na pasta do projeto |
| | `CLAUDE_OFFICE_CLAUDE_BIN` | `claude` no PATH |
| | `CLAUDE_OFFICE_MAX_AGENTS` | `4` processos gerenciados |

Salas fixadas, sessões gerenciadas e o último evento de uso do plano ficam em `data/`, ignorado pelo Git. O medidor no topo aparece depois que o CLI envia dados das janelas de uso de 5 horas e semanal.

### Iniciar com o Windows

No PowerShell, na pasta do projeto, use os comandos abaixo para registrar, consultar ou remover a tarefa de logon:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/windows-startup.ps1 -Action Install
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/windows-startup.ps1 -Action Status
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/windows-startup.ps1 -Action Remove
```

A tarefa usa a sua conta, inicia só o servidor em segundo plano no próximo logon e grava a saída em `data/startup.log`. Depois, abra [localhost:4317](http://localhost:4317/) quando quiser usar o mapa. Se registrar com `-Port 4320`, use essa porta no navegador. Se mover a pasta do projeto ou trocar a instalação do Node, remova a tarefa antes da mudança e registre-a novamente depois.

### Hooks opcionais

Para melhorar os avisos de permissão e fim de turno de sessões externas, instale os hooks:

```sh
npm run install-hooks
npm run uninstall-hooks
```

O primeiro comando faz backup de `~/.claude/settings.json` antes de adicionar os hooks. O segundo remove as entradas do Claude Office. Abra uma nova sessão do Claude Code para usar a configuração atualizada.

## Como funciona

O servidor Node acompanha os transcripts JSONL do Claude Code, consulta o Git e transmite eventos ao navegador via SSE. Os agentes iniciados pelo mapa rodam o CLI em modo não interativo, na pasta da sala. A interface recebe texto parcial dessas sessões. Nas sessões externas, as mudanças chegam por blocos conforme o transcript é gravado. O balão mostra o estado **pensando** quando o CLI sinaliza atividade sem expor o texto de raciocínio.

- [`server/`](server/) reúne HTTP, sessões, leitura dos transcripts, Git e hooks.
- [`public/`](public/) contém o mapa em Canvas 2D, a interface e o tema.
- [`scripts/`](scripts/) contém o instalador de hooks, o simulador do CLI e a inicialização opcional com o Windows.
- [`test/`](test/) contém os testes de transcripts e controle de agentes.
- [`ROADMAP.md`](ROADMAP.md) acompanha as próximas fases.

Rode `npm test` para verificar a leitura incremental de transcripts e o ciclo de controle de uma sessão. Os testes usam arquivos temporários e o Claude simulado, sem precisar de login.

Para testar pedidos de permissão e respostas em tempo real sem usar o plano Claude, rode o simulador em um terminal PowerShell:

```powershell
$env:CLAUDE_OFFICE_CLAUDE_BIN = "scripts/mock-claude.js"
$env:CLAUDE_OFFICE_MOCK_PROJECTS = "$env:TEMP\office-mock"
npm start -- --port 4319 --projects "$env:CLAUDE_OFFICE_MOCK_PROJECTS" --data "$env:TEMP\office-mock-data"
```

## Desempenho

O servidor reaproveita a comparação Git enquanto os commits continuam iguais e compartilha a consulta da base por repositório. Em uma medição local no Windows, com worktrees sintéticas limpas do mesmo repositório, um ciclo com cache aquecido disparou:

| Salas | Chamadas Git antes | Chamadas Git depois |
| --- | ---: | ---: |
| 5 | 25 | 7 |
| 20 | 100 | 22 |
| 50 | 250 | 52 |

Com o escritório parado, a atualização dos personagens acompanha o ritmo de desenho ocioso, em torno de 8 vezes por segundo. A página volta a atualizar a cada quadro quando há animação ou interação.

## Créditos

A arte vem de dois pacotes da Kenney, ambos licenciados em CC0. As licenças acompanham as imagens em [`public/assets/kenney/`](public/assets/kenney/).

- [RPG Urban Pack](https://kenney.nl/assets/rpg-urban-pack): os personagens, o piso de concreto do corredor, o elevador (porta dupla), a caixa de correio, a vitrine das salas e a máquina de bebidas.
- [Roguelike Indoors](https://kenney.nl/assets/roguelike-indoors): mesas, cadeiras, mesa de reunião, plantas, quadros, o sofá e o tapete.

Continua desenhado em Canvas o que não existe em pacote CC0 nesse estilo: monitores, teclado, rack de servidores, quadro branco, estante de livros, radinho, papéis, caneca e o envelope. Também são desenhados os pisos e as paredes das salas, que carregam a paleta de cada repositório. A mesma arte em Canvas serve de reserva se as imagens não carregarem.

Os logos da stack são do [Simple Icons](https://simpleicons.org) 16.39.0, licenciados em CC0, em [`public/assets/stack/`](public/assets/stack/), com a licença e o aviso do projeto. As marcas continuam pertencendo aos seus donos: veja o [`DISCLAIMER.md`](public/assets/stack/DISCLAIMER.md).
