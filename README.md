# Claude Office

Um escritório 2D em pixel art onde dá para ver os agentes do Claude Code trabalhando.
Cada **sala é uma worktree** (ou pasta de projeto). Cada **personagem é uma sessão ou subagente**.
Eles andam até o móvel certo para o que estão fazendo, falam em balões, chamam subagentes
para a mesa de reunião e levantam a mão quando precisam de você.

Não tem dependências: só Node 20+ e um navegador.

```powershell
npm start            # lê suas sessões reais → http://localhost:4317
npm run demo         # agentes falsos, para ver sem nenhuma sessão aberta
```

Opções: `--port 4317`, `--hours 3` (janela de sessões mostradas), `--projects <pasta>`.

## O que cada coisa no mapa significa

| No mapa | No Claude Code |
|---|---|
| Sala | Pasta/worktree onde a sessão roda (`cwd`). As outras worktrees do mesmo repo aparecem como salas apagadas. |
| Personagem | Sessão principal. Com antena (e menor): subagente (`Agent`/`Task`). |
| 📖 Estante | `Read`, `Grep`, `Glob` |
| ✏️ Mesa com monitor | `Edit`, `Write` (o monitor liga quando alguém senta) |
| ⌨️ Rack de servidores | `Bash`, `PowerShell` |
| 🌐 Janela | `WebSearch`, `WebFetch`, ferramentas de navegador |
| 📋 Quadro branco | `TodoWrite`, planos |
| 🤝 Mesa de reunião | Chamando subagente, `SendMessage` (um envelope voa até o outro agente) |
| 🛋️ Sofá / ☕ café | Ocioso há um tempo (com `z z` depois de 1 min) |
| Balão branco | Texto que o agente escreveu |
| Balão roxo | Raciocínio (ver limitação abaixo) |
| Balão amarelo | Sua mensagem chegando para o agente |
| `!` amarelo | Esperando você (permissão ou pergunta) |

Clique num agente (no mapa ou na lista) para ver o histórico. Dá para marcar "seguir com a câmera".
Arraste para mover, use a roda para zoom e dê dois cliques para enquadrar tudo.

O mapa se ajusta ao espaço livre: escolhe quantas colunas de salas deixam tudo maior
(1 coluna numa janela estreita, lado a lado numa larga) e se reenquadra quando a janela muda de
tamanho, a menos que você tenha mexido na câmera. Os botões **Legenda** e **Painel** no topo
liberam mais espaço.

### Escolher as salas

Por padrão o mapa mostra só as salas que têm agente. Na seção **Salas** do painel:

- **mostrar worktrees sem agente** inclui também as worktrees vazias dos repos ativos.
- A caixa de cada **sala** fixa ou esconde aquela worktree. A caixa do **repo** faz isso com todas as dele.
- O chip **fixa**/**oculta** indica que a escolha é sua. Clique nele para voltar ao automático.
- Clicar no nome da sala (no filtro ou na lista) leva a câmera até ela.
- Uma sala escondida com agente esperando você mostra ✋ no filtro, e o aviso continua no topo.

As escolhas ficam salvas no navegador.

## Iniciar e conversar com agentes pelo mapa

O mapa também cria os próprios agentes. Não precisa abrir o Claude: basta o servidor rodando.

1. **Uma vez só:** faça login no Claude Code pelo terminal. O app desktop tem login próprio, que não vale para o CLI.

   ```powershell
   claude auth login
   ```

2. **Sala:** em **Salas → Adicionar pasta como sala**, cole o caminho de um projeto. A pasta vira uma
   sala fixa (📌), e as worktrees do mesmo repositório aparecem junto.
3. **Agente:** clique em **+ agente** na sala, escreva a tarefa e escolha as permissões:
   - **Aceitar edições** (padrão): edita arquivos sozinho; comandos pedem sua aprovação no mapa.
   - **Perguntar**: edições e comandos pedem sua aprovação no mapa.
   - **Automático**: um classificador decide; só os casos duvidosos chegam a você.
   - **Só planejar**: lê e propõe, não altera nada.
4. **Conversa:** o agente entra pelo elevador e já vem selecionado. No painel você manda mensagens
   (Enter envia) e usa **Parar** para interromper o turno atual. O texto e o raciocínio aparecem
   no balão enquanto são escritos.
5. **Permissões:** quando o agente precisa de aprovação, ele levanta a mão (✋ com o comando no
   balão), e o painel dele mostra o pedido com **Permitir**, **Permitir nesta sessão** e **Negar**.
   "Nesta sessão" usa a regra que o próprio Claude Code sugere (por exemplo `mkdir caixa-a *`),
   só enquanto o processo do agente estiver aberto. Nada é gravado nos arquivos de configuração.
   Se você estiver olhando outro agente, um aviso aparece no canto da tela.

### Salas novas (worktrees)

Em qualquer sala de um repositório git, **⎇ nova** cria uma worktree com uma branch própria,
a partir da branch daquela sala. Se você escrever uma tarefa, um agente já começa a trabalhar nela.
A pasta fica **ao lado** do repositório, e não dentro dele, para não aparecer no `git status`:

```
projetos/
  loja/                      ← repositório (sala "loja")
  loja-worktrees/
    feat-pagamento/          ← sala nova, branch feat/pagamento
```

**⤴ juntar**, numa worktree, junta a branch dela na branch que está checada na pasta principal
(normalmente `main`). Antes, mostra os commits que entram e os arquivos alterados. Recusa se a
worktree ou a pasta principal tiverem alterações não commitadas, se um agente estiver trabalhando
na sala ou se não houver nada novo. Em caso de conflito, o merge é desfeito na hora (a principal
fica exatamente como estava) e, se houver um agente do mapa na sala, dá para pedir que ele junte a
principal na branch dele e resolva os conflitos lá. Depois de juntar, a janela oferece remover a worktree.

O 🗑 ao lado de uma worktree, na seção **Salas**, remove a pasta com `git worktree remove`. O git
recusa se houver alterações não commitadas, e o mapa recusa se houver agente conectado. A branch
continua existindo. O repositório principal nunca pode ser removido por ali.

### Acompanhar o trabalho

- **Git de cada sala**, na placa do mapa e na lista: `✎2 +1 −0` mostra arquivos com alterações
  não commitadas e as linhas, `↑1` os commits à frente da branch principal (o upstream, no caso da
  pasta principal) e `↓` os atrás. `✓` quer dizer limpo. Passe o mouse para ver a explicação.
  Atualiza a cada 20 s e logo depois que um agente edita ou roda comandos na sala.
- **VS Code / pasta**: abre a sala no VS Code ou no gerenciador de arquivos.
- **Uso do plano** no topo: quanto da janela de 5 h e da semanal você já usou, com o horário de
  renovação. O número vem do próprio CLI a cada resposta de um agente do mapa.
- **🔔 Notificações**: com o mapa fora de foco, avisa quando um agente termina ou precisa de você.
  Clicar na notificação abre o agente.

Como funciona: o servidor roda `claude -p --input-format stream-json --output-format stream-json
--permission-prompt-tool stdio` na pasta da sala, com o seu login, e conversa com ele pelo stdin.
Os pedidos de permissão chegam como `control_request` (`can_use_tool`) e são respondidos com
`control_response`, o mesmo protocolo que o Agent SDK usa. Ferramentas e falas continuam
vindo do transcript, como em qualquer sessão. Um processo parado há 15 minutos é fechado, e a
sessão fica **retomável**: a próxima mensagem a continua com `--resume`. O mesmo vale depois de
reiniciar o servidor. A lista dessas sessões e das salas fixadas fica em `data/` (fora do git).

Limites:

- Só sessões **criadas pelo mapa** aceitam mensagens. O mapa nunca escreve em sessões abertas no
  app ou no terminal, porque dois programas escrevendo na mesma sessão podem corrompê-la. Para
  elas, o painel oferece **Continuar no mapa**: cria uma cópia com `--fork-session` (mesmo
  histórico, id novo), e a original fica intacta. A cópia aparece como "<nome> · mapa".
- O agente usa o seu plano do Claude, como se você rodasse `claude` no terminal.
- Cada agente aberto é um processo do claude com ~200 MB. O mapa mantém no máximo **4** ao mesmo
  tempo (`CLAUDE_OFFICE_MAX_AGENTS`). Para abrir mais um, fecha o ocioso mais antigo, que continua
  retomável. Se todos estiverem trabalhando, ele avisa.
- O servidor precisa ficar aberto: fechar o servidor encerra os agentes, que continuam retomáveis.
- As rotas de controle só aceitam pedidos JSON da própria página (checagem de Host e de Origin).

Para testar sem gastar uso nem precisar de login, existe um `claude` falso:

```powershell
$env:CLAUDE_OFFICE_CLAUDE_BIN = "scripts/mock-claude.js"; $env:CLAUDE_OFFICE_MOCK_PROJECTS = "$env:TEMP\office-mock"; node server/index.js --port 4319 --projects "$env:TEMP\office-mock" --data "$env:TEMP\office-mock-data"
```

## De onde vêm os dados

1. **Transcripts** em `~/.claude/projects/**/<sessão>.jsonl` e `<sessão>/subagents/agent-*.jsonl`.
   O servidor lê o fim de cada arquivo modificado nas últimas horas e acompanha as linhas novas.
   Isso já dá ferramentas, textos, raciocínio, subagentes, pasta e título da sessão.
2. **git**: `git rev-parse` descobre a worktree de cada pasta, e `git worktree list` cria as salas vizinhas.
3. **Hooks (opcional)** completam o que não fica no transcript: "esperando permissão" e o fim exato do turno.

```powershell
npm run install-hooks     # adiciona os hooks em ~/.claude/settings.json (faz backup antes)
npm run uninstall-hooks   # remove só os hooks do Claude Office
```

Os hooks rodam `hooks/forward.js`, que envia ao servidor só o tipo do evento, o id da sessão
e a mensagem curta. Se o servidor estiver desligado, ele sai em silêncio sem atrasar o Claude.

## Limitações

- **Raciocínio:** nas versões atuais, o transcript guarda o bloco de raciocínio com o texto
  ocultado. O balão mostra "pensando… Ns" com a duração e só mostra o texto quando ele existe.
- **Atraso:** o transcript é escrito por bloco de resposta, não token a token. O que aparece no
  mapa tem alguns segundos de atraso, e rajadas de ações são aceleradas para não acumular.
- **Posições simbólicas:** o agente não "anda" de verdade. A posição é uma tradução visual
  do tipo de ferramenta que ele está usando.
- O servidor só aceita conexões do próprio computador (`127.0.0.1`, com checagem de Host).

## Estrutura

```
server/
  index.js        HTTP + SSE + /hook, serve public/
  transcripts.js  acompanha os .jsonl e interpreta cada linha
  office.js       estado (salas, agentes, histórico) e eventos
  git.js          worktree/repo de cada pasta
  hooks.js        eventos dos hooks → status
  runner.js       agentes do mapa: roda o claude, mensagens, parar, texto ao vivo
  demo.js         agentes falsos
public/
  js/world.js     planta: salas, móveis, estações, pathfinding
  js/art.js       pixel art desenhada em código
  js/crew.js      comportamento: atividade → destino, balão, interação
  js/ui.js        painel lateral
  js/main.js      câmera, laço de desenho, conexão SSE
hooks/forward.js  ponte hook → servidor
scripts/install-hooks.js
```

## Desempenho

Medido com sessões reais: o servidor usa ~60 MB e ~0,5% de CPU ocioso, e cada quadro do mapa
leva 0,2–0,3 ms, inclusive com 30 agentes (o limite para 60 fps é 16,7 ms). Quando nada se mexe,
o mapa desenha só 8 vezes por segundo, e com a aba escondida o navegador pausa a animação. O peso
real são os processos do `claude`, cerca de 200 MB cada.

## Arte e créditos

Personagens e móveis vêm de dois pacotes da [Kenney](https://kenney.nl), licença
[CC0](https://creativecommons.org/publicdomain/zero/1.0/) (domínio público, sem atribuição obrigatória):

- [RPG Urban Pack](https://kenney.nl/assets/rpg-urban-pack) → `public/assets/kenney/urban.png` (as 6 pessoas, andando em 4 direções)
- [Roguelike Indoors](https://kenney.nl/assets/roguelike-indoors) → `public/assets/kenney/indoor.png` (mesas, cadeiras, plantas, quadros)

As licenças originais estão ao lado das imagens. O resto (paredes, chão, estante, monitores,
rack, sofá, cafeteira) é desenhado em código em `art.js`, que também serve de reserva se as
imagens não carregarem. Para escolher outros tiles, abra `/dev/tiles.html?sheet=indoor&x=0&y=0&w=14&h=9&s=3`,
que mostra cada tile com a coordenada dele.

## Ideias para depois

- Criar uma worktree nova pelo mapa ("Nova sala") já com um agente dentro.
- "Continuar no mapa" para sessões do app/terminal, criando uma ramificação com `--fork-session`.
- Sprites desenhados à mão (trocar `art.js`), móveis por tipo de projeto, som ambiente.
- Histórico/replay: arrastar uma linha do tempo e rever o dia do escritório.
