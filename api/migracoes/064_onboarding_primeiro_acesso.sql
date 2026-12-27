-- Onboarding obrigatório no primeiro acesso de cada novo escritório criado.
ALTER TABLE contas
  ADD COLUMN IF NOT EXISTS onboarding_pendente boolean NOT NULL DEFAULT true;

-- Conta 1 (demonstração inicial) já operante; novos escritórios (incluindo ID 2) iniciam com onboarding_pendente = true.
UPDATE contas SET onboarding_pendente = false WHERE id = 1;
