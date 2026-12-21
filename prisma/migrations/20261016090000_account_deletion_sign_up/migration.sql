-- 1) Suppression de compte chauffeur (DELETE /app/auth/me) : les paiements
--    sont conservés (obligation légale), détachés du compte (accountId NULL)
--    au lieu d'être supprimés en cascade.
ALTER TABLE `payments` DROP FOREIGN KEY `payments_accountId_fkey`;
ALTER TABLE `payments` MODIFY `accountId` VARCHAR(191) NULL;
ALTER TABLE `payments` ADD CONSTRAINT `payments_accountId_fkey` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- 2) Inscription explicite : purpose SIGN_UP de POST /app/auth/otp/request.
ALTER TABLE `otp_challenges` MODIFY `purpose` ENUM('SIGN_IN', 'SIGN_UP', 'PHONE_CHANGE', 'PIN_RESET') NOT NULL DEFAULT 'SIGN_IN';
