import type { CategoryId } from '../types';
import {
  IconCatBanknote, IconCatBill, IconCatBook, IconCatBus, IconCatCar, IconCatCoins, IconCatFood, IconCatGift, IconCatHealth, IconCatRepeat,
  IconCatMeal, IconCatOther, IconCatRefund, IconCatShopping, IconCatSprout, IconCatTicket, IconCatWrench,
} from './Icons';

const ICONS: Record<CategoryId, typeof IconCatOther> = {
  alimentacao: IconCatFood,
  compras: IconCatShopping,
  transporte: IconCatCar,
  contas: IconCatBill,
  lazer: IconCatTicket,
  saude: IconCatHealth,
  educacao: IconCatBook,
  servicos: IconCatWrench,
  assinaturas: IconCatRepeat,
  presentes: IconCatGift,
  investimentos: IconCatSprout,
  vrva: IconCatMeal,
  vt: IconCatBus,
  salario: IconCatBanknote,
  reembolso: IconCatRefund,
  extra: IconCatCoins,
  outros: IconCatOther,
};

/** Ícone de traço da categoria; a cor vem de quem o usa (currentColor). */
export function CategoryIcon({ id, size = 18 }: { id: CategoryId; size?: number }) {
  const Icon = ICONS[id] ?? IconCatOther;
  return <Icon size={size} />;
}
