-- Runs once when the MySQL container is first created.
-- Database-per-service: each microservice owns its own database and user.
CREATE DATABASE IF NOT EXISTS propertydb;
CREATE DATABASE IF NOT EXISTS agentdb;
CREATE DATABASE IF NOT EXISTS enquirydb;

CREATE USER IF NOT EXISTS 'property_user'@'%' IDENTIFIED BY 'property_pass';
CREATE USER IF NOT EXISTS 'agent_user'@'%'    IDENTIFIED BY 'agent_pass';
CREATE USER IF NOT EXISTS 'enquiry_user'@'%'  IDENTIFIED BY 'enquiry_pass';

GRANT ALL PRIVILEGES ON propertydb.* TO 'property_user'@'%';
GRANT ALL PRIVILEGES ON agentdb.*    TO 'agent_user'@'%';
GRANT ALL PRIVILEGES ON enquirydb.*  TO 'enquiry_user'@'%';
FLUSH PRIVILEGES;
