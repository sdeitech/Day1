import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ShopModule } from './shop/shop.module';
import { AgentModule } from './agent/agent.module';
import { WebModule } from './web/web.module';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), ShopModule, AgentModule, WebModule],
})
export class AppModule {}
