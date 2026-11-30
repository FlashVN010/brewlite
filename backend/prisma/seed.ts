import { IngredientUnit, PrismaClient, ProductCategory, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

const productData = [
  {
    name: 'Cà phê sữa',
    price: 35000,
    imageUrl: '/images/cf-sua.jpg',
    category: ProductCategory.coffee,
  },
  {
    name: 'Americano',
    price: 40000,
    imageUrl: '/images/americano.jpg',
    category: ProductCategory.coffee,
  },
  {
    name: 'Cappuccino',
    price: 45000,
    imageUrl: '/images/cappuccino.jpg',
    category: ProductCategory.coffee,
  },
  {
    name: 'Trà đào',
    price: 39000,
    imageUrl: '/images/tra-dao.jpg',
    category: ProductCategory.tea,
  },
  {
    name: 'Latte',
    price: 45000,
    imageUrl: '/images/latte.jpg',
    category: ProductCategory.coffee,
  },
  {
    name: 'Trà sữa',
    price: 40000,
    imageUrl: '/images/tra-sua.jpg',
    category: ProductCategory.tea,
  },
];

const userData = [
  { email: 'demo@brewlite.vn', password: 'BrewLite123!', role: UserRole.STAFF },
  { email: 'customer@brewlite.vn', password: 'BrewLite123!', role: UserRole.CUSTOMER },
];

// Illustrative quantities only; replace with the shop's actual recipes.
const ingredientData = [
  { name: 'Coffee', unit: IngredientUnit.g, stock: 10000 },
  { name: 'Condensed milk', unit: IngredientUnit.ml, stock: 10000 },
  { name: 'Water', unit: IngredientUnit.ml, stock: 100000 },
  { name: 'Milk', unit: IngredientUnit.ml, stock: 20000 },
  { name: 'Tea', unit: IngredientUnit.g, stock: 5000 },
  { name: 'Peach syrup', unit: IngredientUnit.ml, stock: 10000 },
  { name: 'Pearls', unit: IngredientUnit.g, stock: 5000 },
  { name: 'Cream', unit: IngredientUnit.g, stock: 5000 },
  { name: 'Pudding', unit: IngredientUnit.g, stock: 5000 },
];
const baseRecipes: Record<string, Record<string, number>> = {
  'Cà phê sữa': { Coffee: 20, 'Condensed milk': 30, Water: 100 },
  Americano: { Coffee: 20, Water: 200 },
  Cappuccino: { Coffee: 20, Milk: 150 },
  'Trà đào': { Tea: 5, 'Peach syrup': 30, Water: 200 },
  Latte: { Coffee: 20, Milk: 200 },
  'Trà sữa': { Tea: 5, Milk: 100, 'Condensed milk': 20, Water: 100 },
};
const toppingRecipes = [
  { code: 'tran-chau', name: 'Trân châu', ingredient: 'Pearls', quantity: 30 },
  { code: 'kem', name: 'Kem', ingredient: 'Cream', quantity: 20 },
  { code: 'pudding', name: 'Pudding', ingredient: 'Pudding', quantity: 30 },
];

async function main() {
  for (const user of userData) {
    const existingUser = await prisma.user.findUnique({
      where: { email: user.email },
    });
    let savedUser =
      existingUser ??
      (await prisma.user.create({
        data: {
          email: user.email,
          passwordHash: await bcrypt.hash(user.password, 10),
          role: user.role,
        },
      }));
    if (user.role === UserRole.STAFF && savedUser.role !== UserRole.STAFF) {
      savedUser = await prisma.user.update({
        where: { id: savedUser.id },
        data: { role: UserRole.STAFF },
      });
    }
  }

  await prisma.promotion.upsert({
    where: { code: 'WELCOME10' },
    update: {
      discountPercent: 10,
      minOrderAmount: 50000,
      startsAt: new Date('2026-01-01T00:00:00.000Z'),
      expiresAt: new Date('2099-12-31T23:59:59.999Z'),
      active: true,
    },
    create: {
      code: 'WELCOME10',
      discountPercent: 10,
      minOrderAmount: 50000,
      startsAt: new Date('2026-01-01T00:00:00.000Z'),
      expiresAt: new Date('2099-12-31T23:59:59.999Z'),
      active: true,
    },
  });

  const products = new Map<string, { id: number }>();
  for (const product of productData) {
    const existingProduct = await prisma.product.findFirst({
      where: { name: product.name },
    });
    const savedProduct = existingProduct
      ? await prisma.product.update({
          where: { id: existingProduct.id },
          data: {
            name: product.name,
            price: product.price,
            imageUrl: product.imageUrl,
            category: product.category,
          },
        })
      : await prisma.product.create({ data: product });
    products.set(savedProduct.name, {
      id: savedProduct.id,
    });
  }

  const ingredients = new Map<string, number>();
  for (const ingredient of ingredientData) {
    const saved = await prisma.ingredient.upsert({
      where: { name: ingredient.name },
      update: {},
      create: ingredient,
    });
    ingredients.set(saved.name, saved.id);
  }
  const ingredientId = (name: string) => {
    const id = ingredients.get(name);
    if (id === undefined) throw new Error(`Missing seed ingredient: ${name}`);
    return id;
  };
  for (const [name, product] of products) {
    for (const [size, factor] of [['S', 0.8], ['M', 1], ['L', 1.2]] as const) {
      await prisma.productRecipe.upsert({
        where: { productId_size: { productId: product.id, size } },
        update: {},
        create: {
          productId: product.id,
          size,
          ingredients: {
            create: Object.entries(baseRecipes[name]).map(([name, quantity]) => ({
              ingredientId: ingredientId(name), quantity: quantity * factor,
            })),
          },
        },
      });
    }
  }
  for (const topping of toppingRecipes) {
    await prisma.topping.upsert({
      where: { code: topping.code },
      update: {},
      create: {
        code: topping.code,
        name: topping.name,
        ingredients: {
          create: { ingredientId: ingredientId(topping.ingredient), quantity: topping.quantity },
        },
      },
    });
  }

  console.log(
    'Đã nạp dữ liệu mẫu: 2 users, 6 products, nguyên liệu, công thức, topping và khuyến mãi. Không tạo đơn hoặc thanh toán giả lập.',
  );
  console.log('Tài khoản mẫu: demo@brewlite.vn / BrewLite123!');
}

main()
  .catch((error: unknown) => {
    console.error('Không thể nạp dữ liệu mẫu:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
