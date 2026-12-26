const bcrypt = require('bcryptjs');
const ShopSettings = require('../models/ShopSettings');
const Coupon = require('../models/Coupon');

async function seedDefaults() {
  const existing = await ShopSettings.findOne();
  if (!existing) {
    const defaultPassword = process.env.ADMIN_PASSWORD || 'AMAR12345';
    const passwordHash = await bcrypt.hash(defaultPassword, 10);
    await ShopSettings.create({
      shopCode: process.env.SHOP_CODE || 'QRPRINT01',
      adminCredentials: {
        username: process.env.ADMIN_USERNAME || 'Rajesh9430',
        passwordHash,
      },
    });
    console.log('Seeded default ShopSettings');
  }

  const couponCount = await Coupon.countDocuments();
  if (couponCount === 0) {
    await Coupon.create({
      code: 'WELCOME10',
      discountPercent: 10,
      maxDiscount: 30,
      minOrderAmount: 20,
      active: true,
    });
  }
}

module.exports = { seedDefaults };
