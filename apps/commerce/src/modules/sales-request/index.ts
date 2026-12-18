// Register the isolated quote-request domain alongside upstream commerce modules.
import { Module } from '@medusajs/framework/utils';
import SalesRequestService from './service';
export const SALES_REQUEST_MODULE = 'salesRequest';
export default Module(SALES_REQUEST_MODULE, { service: SalesRequestService });
