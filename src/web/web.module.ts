import { Module } from '@nestjs/common';
import { ShopModule } from '../shop/shop.module';
import { WebController } from './web.controller';

@Module({ imports: [ShopModule], controllers: [WebController] })
export class WebModule {}
