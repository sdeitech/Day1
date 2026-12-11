-- Hotel Management Agent - PostgreSQL Schema & Seed Data
-- Run this in pgAdmin against your database (e.g., hotel_agent_db),
-- or let the .NET backend initialize and seed these tables automatically on startup.

CREATE TABLE IF NOT EXISTS hotels (
    id SERIAL PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    city VARCHAR(100) NOT NULL,
    location VARCHAR(150) NOT NULL,
    address TEXT NOT NULL,
    rating NUMERIC(2,1) DEFAULT 4.2,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS room_categories (
    id SERIAL PRIMARY KEY,
    hotel_id INTEGER NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
    category_name VARCHAR(80) NOT NULL,
    total_rooms INTEGER NOT NULL CHECK (total_rooms >= 0),
    available_rooms INTEGER NOT NULL CHECK (available_rooms >= 0 AND available_rooms <= total_rooms),
    price_per_night NUMERIC(10,2) NOT NULL CHECK (price_per_night >= 0),
    amenities TEXT NOT NULL DEFAULT '',
    UNIQUE (hotel_id, category_name)
);

CREATE TABLE IF NOT EXISTS bookings (
    id SERIAL PRIMARY KEY,
    booking_code VARCHAR(20) NOT NULL UNIQUE,
    hotel_id INTEGER NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
    room_category_id INTEGER NOT NULL REFERENCES room_categories(id) ON DELETE CASCADE,
    guest_name VARCHAR(150) NOT NULL,
    rooms_booked INTEGER NOT NULL DEFAULT 1 CHECK (rooms_booked > 0),
    check_in_date DATE NOT NULL DEFAULT CURRENT_DATE,
    check_out_date DATE NOT NULL DEFAULT (CURRENT_DATE + 1),
    status VARCHAR(30) NOT NULL DEFAULT 'CONFIRMED',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Seed sample hotels & room inventory only when hotels table is empty
INSERT INTO hotels (name, city, location, address, rating)
SELECT * FROM (VALUES
    ('Grand Plaza Delhi', 'Delhi', 'Connaught Place', '14 Sansad Marg, Connaught Place, New Delhi', 4.6),
    ('Aerocity Stay', 'Delhi', 'Aerocity', 'Plot 7, Hospitality District, Aerocity, New Delhi', 4.4),
    ('Marine Drive Suites', 'Mumbai', 'Marine Drive', '88 Netaji Subhash Chandra Road, Mumbai', 4.7),
    ('Bandra Bay Inn', 'Mumbai', 'Bandra West', '22 Carter Road, Bandra West, Mumbai', 4.3),
    ('Coastal Pearl Resort', 'Goa', 'Calangute', 'Calangute Beach Road, North Goa', 4.5),
    ('Pink City Heritage', 'Jaipur', 'MI Road', '102 Mirza Ismail Road, Jaipur', 4.4)
) AS v(name, city, location, address, rating)
WHERE NOT EXISTS (SELECT 1 FROM hotels LIMIT 1);

-- Seed room categories (notice Grand Plaza Delhi & Coastal Pearl Resort have 0 Deluxe rooms so alternative-suggestion flow works naturally)
INSERT INTO room_categories (hotel_id, category_name, total_rooms, available_rooms, price_per_night, amenities)
SELECT h.id, r.category_name, r.total_rooms, r.available_rooms, r.price_per_night, r.amenities
FROM hotels h
JOIN (VALUES
    ('Grand Plaza Delhi', 'Standard', 10, 4, 3500.00, 'Wi-Fi, AC, TV, Breakfast'),
    ('Grand Plaza Delhi', 'Deluxe', 6, 0, 5500.00, 'Wi-Fi, AC, City View, Breakfast, Mini Bar'),
    ('Grand Plaza Delhi', 'Master Bedroom', 4, 3, 7800.00, 'Wi-Fi, AC, King Bed, Lounge Area, Breakfast'),
    ('Grand Plaza Delhi', 'Suite', 2, 1, 11500.00, 'Wi-Fi, AC, Living Room, Jacuzzi, All Meals'),

    ('Aerocity Stay', 'Standard', 12, 6, 4000.00, 'Wi-Fi, AC, Airport Shuttle'),
    ('Aerocity Stay', 'Deluxe', 8, 2, 6200.00, 'Wi-Fi, AC, Soundproof Windows, Breakfast'),
    ('Aerocity Stay', 'Master Bedroom', 4, 2, 8500.00, 'Wi-Fi, AC, King Bed, Workspace, Breakfast'),

    ('Marine Drive Suites', 'Standard', 8, 2, 4800.00, 'Wi-Fi, AC, Breakfast'),
    ('Marine Drive Suites', 'Deluxe', 6, 3, 7200.00, 'Wi-Fi, AC, Partial Sea View, Breakfast'),
    ('Marine Drive Suites', 'Master Bedroom', 4, 2, 9800.00, 'Wi-Fi, AC, Full Sea View, King Bed, Balcony'),

    ('Bandra Bay Inn', 'Standard', 10, 5, 4200.00, 'Wi-Fi, AC, Breakfast'),
    ('Bandra Bay Inn', 'Deluxe', 5, 0, 6500.00, 'Wi-Fi, AC, Balcony, Breakfast'),
    ('Bandra Bay Inn', 'Master Bedroom', 3, 2, 8900.00, 'Wi-Fi, AC, King Bed, Terrace Access'),

    ('Coastal Pearl Resort', 'Standard', 10, 5, 3800.00, 'Wi-Fi, AC, Pool Access'),
    ('Coastal Pearl Resort', 'Deluxe', 6, 0, 5900.00, 'Wi-Fi, AC, Pool View, Breakfast'),
    ('Coastal Pearl Resort', 'Master Bedroom', 5, 4, 8200.00, 'Wi-Fi, AC, Ocean Balcony, King Bed, Breakfast'),

    ('Pink City Heritage', 'Standard', 8, 3, 3200.00, 'Wi-Fi, AC, Courtyard View'),
    ('Pink City Heritage', 'Deluxe', 5, 2, 5100.00, 'Wi-Fi, AC, Heritage Decor, Breakfast'),
    ('Pink City Heritage', 'Master Bedroom', 3, 2, 7400.00, 'Wi-Fi, AC, Royal Suite Decor, King Bed')
) AS r(hotel_name, category_name, total_rooms, available_rooms, price_per_night, amenities)
ON h.name = r.hotel_name
WHERE NOT EXISTS (SELECT 1 FROM room_categories LIMIT 1);
