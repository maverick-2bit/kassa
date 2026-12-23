-- A-Trust online: Die bisherige Vorgabe hs.a-trust.at gibt es nicht (kein DNS-Eintrag), Produktion ist rksv.a-trust.at.
-- Nur die nie erreichbare alte Adresse wird umgestellt; die Abnahme-Umgebung (hs-abnahme) bleibt, wie sie ist.
UPDATE "kassen"
SET "atrust_basis_url" = 'https://rksv.a-trust.at/asignrkonline/v2'
WHERE "atrust_basis_url" ~* '^https://hs\.a-trust\.at(:443)?(/|$)';
