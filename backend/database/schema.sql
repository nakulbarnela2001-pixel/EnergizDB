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

CREATE TABLE IF NOT EXISTS sales_transactions (
  transaction_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  import_batch_id BIGINT UNSIGNED NOT NULL,
  customer_id BIGINT UNSIGNED NOT NULL,
  product_id BIGINT UNSIGNED NOT NULL,
  company VARCHAR(100) NULL,
  voucher_date DATE NULL,
  voucher_number VARCHAR(64) NULL,
  quantity DECIMAL(12,3) NULL,
  scheme_quantity DECIMAL(12,3) NULL,
  scheme_discount DECIMAL(14,2) NULL,
  amount DECIMAL(14,2) NULL,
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
