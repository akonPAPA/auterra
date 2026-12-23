// Use Medusa's generated persistence service so accounts participate in its module lifecycle.
import { MedusaService } from '@medusajs/framework/utils';
import { SalesRequest } from './models/sales-request';
import { CatalogImport } from './models/catalog-import';
import { CustomerAccount } from './models/customer-account';
import { CustomerSession } from './models/customer-session';
import { ProductReview } from './models/product-review';
class SalesRequestService extends MedusaService({ SalesRequest, CatalogImport, CustomerAccount, CustomerSession, ProductReview }) {}
export default SalesRequestService;
