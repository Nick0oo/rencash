ALTER TABLE notices ADD COLUMN app TEXT CHECK(app IN ('Nequi','Bancolombia'));
