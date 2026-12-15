CREATE DATABASE IF NOT EXISTS medical_sales_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE medical_sales_db;

CREATE TABLE IF NOT EXISTS customers (
  customer_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  display_name VARCHAR(255) NOT NULL,
  name_key VARCHAR(255) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (customer_id),
  UNIQUE KEY uq_customers_name_key (name_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS doctors (
  doctor_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  display_name VARCHAR(255) NOT NULL,
  name_key VARCHAR(255) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (doctor_id),
  UNIQUE KEY uq_doctors_name_key (name_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS doctor_chemist_mappings (
  mapping_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  doctor_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  effective_from DATE NOT NULL,
  effective_to DATE NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (mapping_id),
  UNIQUE KEY uq_doctor_chemist_effective_from (doctor_id, customer_id, effective_from),
  KEY idx_doctor_chemist_doctor_dates (doctor_id, effective_from, effective_to),
  KEY idx_doctor_chemist_customer_dates (customer_id, effective_from, effective_to),
  CONSTRAINT fk_doctor_chemist_doctor
    FOREIGN KEY (doctor_id) REFERENCES doctors (doctor_id),
  CONSTRAINT fk_doctor_chemist_customer
    FOREIGN KEY (customer_id) REFERENCES customers (customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sponsorships (
  sponsorship_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  customer_id BIGINT UNSIGNED NOT NULL,
  campaign_name VARCHAR(255) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  spend DECIMAL(14,2) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (sponsorship_id),
  KEY idx_sponsorships_customer_dates (customer_id, start_date, end_date),
  CONSTRAINT fk_sponsorships_customer
    FOREIGN KEY (customer_id) REFERENCES customers (customer_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS products (
  product_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  display_name VARCHAR(255) NOT NULL,
  name_key VARCHAR(255) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (product_id),
  UNIQUE KEY uq_products_name_key (name_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS import_batches (
  import_batch_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  original_filename VARCHAR(255) NOT NULL,
  file_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  report_period_start DATE NULL,
  report_period_end DATE NULL,
  stockist_name VARCHAR(255) NULL,
  headquarters VARCHAR(500) NULL,
  status ENUM('preview', 'committed', 'failed') NOT NULL DEFAULT 'preview',
  parsed_row_count INT UNSIGNED NOT NULL DEFAULT 0,
  valid_row_count INT UNSIGNED NOT NULL DEFAULT 0,
  invalid_row_count INT UNSIGNED NOT NULL DEFAULT 0,
  printed_report_total DECIMAL(14,2) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP NULL DEFAULT NULL,
  PRIMARY KEY (import_batch_id),
  UNIQUE KEY uq_import_batches_file_sha256 (file_sha256),
  KEY idx_import_batches_created_at (created_at),
  KEY idx_import_batches_period (report_period_start, report_period_end)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS import_datasets (
  import_batch_id BIGINT UNSIGNED NOT NULL,
  table_name VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  columns_json JSON NOT NULL,
  row_count INT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (import_batch_id),
  UNIQUE KEY uq_import_datasets_table_name (table_name),
  CONSTRAINT fk_import_datasets_batch
    FOREIGN KEY (import_batch_id) REFERENCES import_batches (import_batch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sales_transactions (
  transaction_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  import_batch_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  company VARCHAR(100) NULL,
  company_code VARCHAR(100) NULL,
  customer_address TEXT NULL,
  area VARCHAR(255) NULL,
  voucher_date DATE NULL,
  voucher_number VARCHAR(64) NULL,
  voucher_type VARCHAR(32) NULL,
  pack VARCHAR(64) NULL,
  batch_number VARCHAR(128) NULL,
  expiry_date DATE NULL,
  quantity DECIMAL(12,3) NULL,
  scheme_quantity DECIMAL(12,3) NULL,
  scheme_discount DECIMAL(14,2) NULL,
  tax_percent DECIMAL(7,4) NULL,
  discount_value DECIMAL(14,4) NULL,
  discount_type VARCHAR(16) NULL,
  mrp DECIMAL(14,2) NULL,
  rate DECIMAL(14,2) NULL,
  amount DECIMAL(14,2) NULL,
  discount_percent DECIMAL(7,4) NULL,
  source_page SMALLINT UNSIGNED NULL,
  source_row_number INT UNSIGNED NOT NULL,
  raw_source_line VARCHAR(1000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (transaction_id),
  UNIQUE KEY uq_sales_transactions_batch_source_row (import_batch_id, source_row_number),
  KEY idx_sales_transactions_customer_date (customer_id, voucher_date),
  KEY idx_sales_transactions_product_date (product_id, voucher_date),
  KEY idx_sales_transactions_voucher_date (voucher_date),
  KEY idx_sales_transactions_voucher_number (voucher_number),
  KEY idx_sales_transactions_company_date (company, voucher_date),
  CONSTRAINT fk_sales_transactions_batch
    FOREIGN KEY (import_batch_id) REFERENCES import_batches (import_batch_id),
  CONSTRAINT fk_sales_transactions_customer
    FOREIGN KEY (customer_id) REFERENCES customers (customer_id),
  CONSTRAINT fk_sales_transactions_product
    FOREIGN KEY (product_id) REFERENCES products (product_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
