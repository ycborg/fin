import { getCategory } from '../data/categories';
import type { CategoryId } from '../types';

export function CategoryDot({ id, size = 8 }: { id: CategoryId; size?: number }) {
  return <span className="dot" style={{ background: getCategory(id).color, width: size, height: size }} aria-hidden="true" />;
}
