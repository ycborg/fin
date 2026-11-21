// Garante que a união CategoryId (src/types.ts) tem exatamente os ids de src/data/categorias.json.
// O JSON é a fonte única; como o TypeScript não tipa literais de JSON, a checagem é feita aqui
// e roda dentro de `npm run typecheck` (e, por consequência, de `npm run build`).
import { readFileSync } from 'node:fs';

const raiz = new URL('../', import.meta.url);
const json = JSON.parse(readFileSync(new URL('src/data/categorias.json', raiz), 'utf8'));
const tipos = readFileSync(new URL('src/types.ts', raiz), 'utf8');

const bloco = tipos.match(/export type CategoryId =([^;]*);/);
if (!bloco) {
  console.error('checar-categorias: não achei "export type CategoryId" em src/types.ts');
  process.exit(1);
}
const naUniao = [...bloco[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
const noJson = json.map((c) => c.id);

const faltamNoTipo = noJson.filter((id) => !naUniao.includes(id));
const sobramNoTipo = naUniao.filter((id) => !noJson.includes(id));
const repetidos = noJson.filter((id, i) => noJson.indexOf(id) !== i);
const nomesRepetidos = json.map((c) => c.nome).filter((n, i, a) => a.indexOf(n) !== i);

const erros = [];
if (faltamNoTipo.length) erros.push(`no JSON mas fora de CategoryId (src/types.ts): ${faltamNoTipo.join(', ')}`);
if (sobramNoTipo.length) erros.push(`em CategoryId mas fora do JSON: ${sobramNoTipo.join(', ')}`);
if (repetidos.length) erros.push(`ids repetidos no JSON: ${repetidos.join(', ')}`);
if (nomesRepetidos.length) erros.push(`nomes repetidos no JSON: ${nomesRepetidos.join(', ')}`);
if (erros.length) {
  console.error('checar-categorias: categorias.json e CategoryId divergem:\n- ' + erros.join('\n- '));
  process.exit(1);
}
