import { Module } from '@nestjs/common';
import { ShopModule } from '../shop/shop.module';
import { AgentController } from './agent.controller';
import { AgentService } from './agent.service';

@Module({ imports: [ShopModule], controllers: [AgentController], providers: [AgentService] })
export class AgentModule {}
