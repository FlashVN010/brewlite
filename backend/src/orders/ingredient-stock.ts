import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

interface StockItem {
  productId: number;
  size: string;
  toppings: string | null;
  qty: number;
}

export async function reserveIngredients(
  tx: Prisma.TransactionClient,
  items: StockItem[],
) {
  const recipes = await tx.productRecipe.findMany({
    where: { OR: items.map(({ productId, size }) => ({ productId, size })) },
    include: { ingredients: true },
  });
  const codes = [...new Set(items.flatMap((item) => item.toppings?.split(',') ?? []))];
  const toppings = await tx.topping.findMany({
    where: { code: { in: codes } },
    include: { ingredients: true },
  });
  const required = new Map<number, Prisma.Decimal>();
  const add = (ingredientId: number, quantity: Prisma.Decimal, qty: number) => {
    if (quantity.lte(0)) {
      throw new BadRequestException('Công thức có định lượng nguyên liệu không hợp lệ');
    }
    required.set(
      ingredientId,
      (required.get(ingredientId) ?? new Prisma.Decimal(0)).plus(quantity.mul(qty)),
    );
  };

  for (const item of items) {
    const recipe = recipes.find(
      (recipe) => recipe.productId === item.productId && recipe.size === item.size,
    );
    if (!recipe?.ingredients.length) {
      throw new BadRequestException(
        `Chưa có công thức cho productId ${item.productId}, size ${item.size}`,
      );
    }
    for (const ingredient of recipe.ingredients) {
      add(ingredient.ingredientId, ingredient.quantity, item.qty);
    }
    for (const code of item.toppings?.split(',') ?? []) {
      const topping = toppings.find((topping) => topping.code === code);
      if (!topping?.ingredients.length) {
        throw new BadRequestException(`Chưa có công thức cho topping "${code}"`);
      }
      for (const ingredient of topping.ingredients) {
        add(ingredient.ingredientId, ingredient.quantity, item.qty);
      }
    }
  }

  const ingredients = await tx.ingredient.findMany({
    where: { id: { in: [...required.keys()] } },
  });
  // Stable lock order avoids deadlocks when orders share several ingredients.
  const reservations = [...required].sort(([a], [b]) => a - b).map(
    ([ingredientId, quantity]) => ({ ingredientId, quantity }),
  );
  for (const { ingredientId, quantity } of reservations) {
    const ingredient = ingredients.find((ingredient) => ingredient.id === ingredientId);
    if (!ingredient || ingredient.stock.lt(quantity)) {
      throw new BadRequestException(
        `Nguyên liệu "${ingredient?.name ?? ingredientId}" không đủ số lượng trong kho`,
      );
    }
    const updated = await tx.ingredient.updateMany({
      where: { id: ingredientId, stock: { gte: quantity } },
      data: { stock: { decrement: quantity } },
    });
    if (updated.count === 0) {
      throw new ConflictException(
        `Nguyên liệu "${ingredient.name}" đã hết hàng do xung đột đặt hàng đồng thời`,
      );
    }
  }
  return reservations;
}
