ALTER TABLE groups ADD COLUMN owner_present INTEGER NOT NULL DEFAULT 0;

-- Существующие группы продолжают работать: ленивая проверка состава перед
-- рассылкой погасит те, где владельца нет.
UPDATE groups SET owner_present = 1;
