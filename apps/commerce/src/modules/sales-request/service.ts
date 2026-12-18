// Use Medusa's generated persistence service so requests participate in its module lifecycle.
import { MedusaService } from '@medusajs/framework/utils';
import { SalesRequest } from './models/sales-request';
class SalesRequestService extends MedusaService({ SalesRequest }) {}
export default SalesRequestService;
