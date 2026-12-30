// Tests never touch a real database file.
process.env.DATABASE_PATH ??= ":memory:";
