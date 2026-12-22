-- Warehouse count from the 12/3 Shirt + Merch count thread (sellable stock, samples excluded);
-- BMT 2022/2024 Sky split from the 12/4 recount.
-- Later changes go through the admin page's recount fields.
INSERT OR REPLACE INTO stock (product, size, qty) VALUES
 ('bmmt-2026-aquatic','S',10),('bmmt-2026-aquatic','M',27),('bmmt-2026-aquatic','L',30),('bmmt-2026-aquatic','XL',2),('bmmt-2026-aquatic','2XL',4),
 ('bmmt-2025-violet','S',8),('bmmt-2025-violet','M',0),('bmmt-2025-violet','L',0),('bmmt-2025-violet','XL',0),('bmmt-2025-violet','2XL',0),
 ('bmmt-2025-blackberry','S',7),('bmmt-2025-blackberry','M',0),('bmmt-2025-blackberry','L',1),('bmmt-2025-blackberry','XL',5),('bmmt-2025-blackberry','2XL',0),
 ('bmt-2024-sky','S',6),('bmt-2024-sky','M',0),('bmt-2024-sky','L',1),('bmt-2024-sky','XL',0),('bmt-2024-sky','2XL',5),
 ('bmt-2024-charcoal','S',1),('bmt-2024-charcoal','M',2),('bmt-2024-charcoal','L',1),('bmt-2024-charcoal','XL',0),('bmt-2024-charcoal','2XL',0),
 ('bmmt-2024-denim','S',0),('bmmt-2024-denim','M',1),('bmmt-2024-denim','L',1),('bmmt-2024-denim','XL',4),('bmmt-2024-denim','2XL',0),
 ('bmt-2023-dark-blue','S',0),('bmt-2023-dark-blue','M',0),('bmt-2023-dark-blue','L',7),('bmt-2023-dark-blue','XL',4),('bmt-2023-dark-blue','2XL',1),
 ('bmt-2023-mint','S',0),('bmt-2023-mint','M',7),('bmt-2023-mint','L',0),('bmt-2023-mint','XL',0),('bmt-2023-mint','2XL',0),('bmt-2023-mint','3XL',1),
 ('bmmt-2023-purple','S',1),('bmmt-2023-purple','M',3),('bmmt-2023-purple','L',1),('bmmt-2023-purple','XL',0),('bmmt-2023-purple','2XL',0),
 ('bmmt-2023-teal','S',2),('bmmt-2023-teal','M',3),('bmmt-2023-teal','L',0),('bmmt-2023-teal','XL',0),('bmmt-2023-teal','2XL',1),
 ('bmt-2022-sky','S',2),('bmt-2022-sky','M',0),('bmt-2022-sky','L',4),('bmt-2022-sky','XL',5),('bmt-2022-sky','2XL',0),
 ('bmt-2026-daisy','S',37),('bmt-2026-daisy','M',75),('bmt-2026-daisy','L',19),('bmt-2026-daisy','XL',7),('bmt-2026-daisy','2XL',2),
 ('tote-bmmt-2026','One size',62);
INSERT OR REPLACE INTO pool (size, free)
  SELECT size, SUM(qty) FROM stock WHERE product NOT LIKE 'tote-%' GROUP BY size;
-- BMT 2026 Daisy and the hidden items below: 12/3 count minus the 12/10 gift pickup.
-- Hidden items are not in the mystery pool.
INSERT OR REPLACE INTO stock (product, size, qty) VALUES
 ('bmt-2026-berry','S',0),('bmt-2026-berry','M',11),('bmt-2026-berry','L',0),('bmt-2026-berry','XL',0),('bmt-2026-berry','2XL',1),
 ('tote-bmt-2026','One size',26);
