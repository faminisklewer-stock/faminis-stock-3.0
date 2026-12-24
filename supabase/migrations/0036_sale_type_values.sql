-- New sale types. Kept in their own migration because a new enum value can only be used
-- after the transaction that added it has committed (0037 uses them).
--
-- MARKETPLACE: a sale through a marketplace chosen from the list in Pengaturan.
-- FREE_SAMPLE: goods sent free to a marketplace affiliate; stock goes out, no money comes in.

alter type public.sale_type add value if not exists 'MARKETPLACE';
alter type public.sale_type add value if not exists 'FREE_SAMPLE';
