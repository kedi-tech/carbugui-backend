-- Poids de bouteilles de gaz proposés par chaque station (6 kg, 12,5 kg…),
-- chacun avec sa disponibilité et son prix. La ligne GAZ de station_products
-- devient un résumé calculé à partir de ces lignes (utils/gasSizes.js).
CREATE TABLE `station_gas_sizes` (
    `id` VARCHAR(191) NOT NULL,
    `stationId` VARCHAR(191) NOT NULL,
    `weightKg` DOUBLE NOT NULL,
    `availability` ENUM('AVAILABLE', 'EMPTY') NOT NULL DEFAULT 'AVAILABLE',
    `priceGnf` INTEGER NULL,
    `updatedAt` DATETIME(3) NOT NULL,
    `updatedById` VARCHAR(191) NULL,

    INDEX `station_gas_sizes_weightKg_availability_idx`(`weightKg`, `availability`),
    UNIQUE INDEX `station_gas_sizes_stationId_weightKg_key`(`stationId`, `weightKg`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `station_gas_sizes` ADD CONSTRAINT `station_gas_sizes_stationId_fkey` FOREIGN KEY (`stationId`) REFERENCES `stations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
