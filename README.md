# fin · caderneta financeira

App pessoal de finanças com um assistente de IA, o **Fin**: você escreve ou fala *"gastei 45 no ifood"* e ele prepara o lançamento para você confirmar. Feito para uso próprio (hoje são duas pessoas usando no dia a dia) e aberto aqui como projeto de estudo.

<p align="center">
  <img src="docs/inicio.jpg" alt="Tela inicial no computador: saldo do mês, evolução, contas do mês e para onde foi o dinheiro" width="800">
</p>
<p align="center">
  <img src="docs/chat.jpg" alt="Chat com o Fin no celular: um gasto pronto para confirmar e a lista de lançamentos do mês" width="260">
  &nbsp;&nbsp;
  <img src="docs/categorias.jpg" alt="Categorias no celular: donut com os gastos do mês e comparação com a média" width="260">
</p>

<sub>Imagens geradas com dados fictícios (o modo de exemplo do app).</sub>

> **Status:** projeto pessoal, em uso, mantido no meu tempo livre. Não é um produto, não está à venda e não tem suporte. O código está aqui para quem quiser estudar, copiar ideias ou montar o seu.

## De onde veio

1. **[oAssistenteFinanceiroBot](https://github.com/ycborg/oAssistenteFinanceiroBot)**: um bot de Telegram feito no n8n, que anotava gastos num banco do Notion. Foi um teste, cheguei a pensar em vender, e ficou por isso mesmo. Hoje está desativado.
2. **Desafio de *vibe coding* da DIO**: um painel web para ver os dados do bot.
3. **Fin**: o painel cresceu, ganhou o próprio assistente, saiu do Notion para um Postgres e virou o app que eu uso todo dia.

## O que ele faz

- **Lançar conversando**, por texto ou áudio: *"comprei um tênis de 300 em 3x"*, *"recebi 200 de freela"*. A IA só interpreta; quem grava é o app, depois que você confirma no card.
- **Perguntar sobre os dados**: *"quanto gastei com uber em outubro?"*, *"quais foram os registros desse mês?"*, *"como estou este mês?"*.
- **Corrigir ou apagar o último**: *"na verdade foi 54"*, *"apaga o último"*. Só quando você pede: um gasto novo logo depois de outro não vira correção.
- **Compras parceladas** como uma compra só, com cada parcela no seu mês.
- **Contas do mês** (fixas): o que já foi pago, o que vence, o que atrasou, sugestões tiradas do histórico e a **previsão do saldo** no fim do mês.
- **Categorias** com donut (toque numa fatia para ver os lançamentos dela) e a comparação de cada categoria com a **média dos últimos 12 meses**, separando gasto regular de gasto ocasional.
- **Calendário** do mês, **busca e filtros** nos lançamentos, **exportação** em CSV e PDF.
- **Mais de um usuário**: cada pessoa tem o próprio login e só vê os próprios dados.
- **Instalável no celular** (PWA) e atualiza sozinho quando sai uma versão nova.
- **Notificações no celular**, curtas e sem insistir: conta que vence amanhã, conta que venceu sem registro, o resumo do mês e um lembrete se passar uma semana sem nenhum lançamento.

## Como funciona

```
Celular / navegador
   │  app React (PWA)
   ▼
Caddy ── login (senha + cookie de sessão por usuário), HTTPS, fail2ban contra força bruta
   │  diz ao n8n quem é o usuário (cabeçalho X-Fin-Usuario)
   ▼
n8n ── API do app (webhooks) ── Postgres (lançamentos e contas fixas, por usuário)
   ├── chat ── Groq (gpt-oss-120b, texto) → se falhar, Gemini (e áudio vai direto ao Gemini)
   └── avisos (9h e 20h) ── fin-push (Web Push, só na rede interna do Docker) ── celular
backup diário: pg_dump na VM + cópia no Google Drive
```

Tudo roda numa VM pequena com Docker. Alguns pontos que deram trabalho e talvez sirvam para alguém:

- **A IA não grava nada.** Ela devolve uma intenção estruturada (`insert`, `query`, `edit_last`...), o app mostra uma prévia e só grava com a sua confirmação. As somas e listas das consultas são feitas no app, com os dados reais: a IA nunca inventa número.
- **Dois provedores de IA.** O Groq responde em menos de 1 s, mas o plano grátis aguenta poucas mensagens por minuto; quando ele recusa, o Gemini assume na hora, com um modelo reserva e novas tentativas. Medi os modelos com mensagens reais antes de escolher.
- **Travas em código, não só no prompt**: o app troca respostas como "anotei!" (dita antes da confirmação) por uma frase neutra, e só aceita "corrigir/apagar" quando a mensagem pede isso.
- **Gravação idempotente**: o app gera o id de cada lançamento, então repetir um pedido que demorou não duplica nada.
- **Fluxos do n8n gerados por código**: os JSON dos fluxos saem de scripts Python (`n8n/fin/scripts`), versionáveis e revisáveis, em vez de editados à mão na interface.

## Estrutura

```
fin-painel/          app (React 19 + TypeScript + Vite, sem biblioteca de UI ou de gráficos)
n8n/fin/scripts/     geradores dos fluxos do n8n (API, chat, backup) e o publicador
n8n/fin/workflows/   fluxos gerados (JSON importável no n8n)
n8n/fin/vm/          banco (SQL), scripts de login/sessão e de backup
n8n/vm/              Caddyfile, fail2ban, serviço de notificações (fin-push)
n8n/vm/docker/       docker-compose de cada pasta na VM: caddy/, fin/ (banco + fin-push) e n8n/
```

## Rodar o app (modo exemplo)

O app tem um modo de exemplo com dados fictícios e um assistente de mentira, sem servidor nenhum:

```bash
cd fin-painel
npm install
cp .env.example .env.development.local
npm run dev
```

Abra `http://localhost:5174/fin/`.

Para usar de verdade, é preciso subir o resto: Postgres e n8n (Docker), aplicar os SQL de `n8n/fin/vm` em ordem, criar no n8n as credenciais (Postgres, Groq, Gemini e, se quiser o backup, Google Drive), gerar e importar os fluxos, configurar o Caddy com o seu domínio e criar os usuários com `fin-senha.sh`. Não há um passo a passo completo: os comentários no início de cada arquivo explicam o que ele faz.

## Licença

[MIT](LICENSE). Use, copie e modifique à vontade, mantendo o aviso de autoria.
