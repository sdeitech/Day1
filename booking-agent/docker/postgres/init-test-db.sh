#!/bin/bash
# Creates the separate database used by the automated test suite.
set -e
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<-EOSQL
    SELECT 'CREATE DATABASE booking_test'
    WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'booking_test')\gexec
    GRANT ALL PRIVILEGES ON DATABASE booking_test TO $POSTGRES_USER;
EOSQL
