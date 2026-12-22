-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ShopSettings" (
    "shop" TEXT NOT NULL PRIMARY KEY,
    "language" TEXT NOT NULL DEFAULT 'auto',
    "tone" TEXT NOT NULL DEFAULT 'neutral',
    "length" TEXT NOT NULL DEFAULT 'medium',
    "bannedWords" TEXT NOT NULL DEFAULT '[]',
    "model" TEXT NOT NULL DEFAULT 'default',
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_ShopSettings" ("bannedWords", "language", "length", "shop", "tone", "updatedAt") SELECT "bannedWords", "language", "length", "shop", "tone", "updatedAt" FROM "ShopSettings";
DROP TABLE "ShopSettings";
ALTER TABLE "new_ShopSettings" RENAME TO "ShopSettings";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
