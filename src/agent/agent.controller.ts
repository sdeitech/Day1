import { Body, Controller, Delete, Param, Post } from '@nestjs/common';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { AgentService } from './agent.service';

class ChatDto {
  @IsString() @IsNotEmpty() @MaxLength(2000) message: string;
  @IsOptional() @IsString() sessionId?: string;
}

@Controller('agent')
export class AgentController {
  constructor(private readonly agent: AgentService) {}

  @Post('chat')
  chat(@Body() dto: ChatDto) {
    return this.agent.chat(dto.message, dto.sessionId);
  }

  @Delete('sessions/:id')
  reset(@Param('id') id: string) {
    return this.agent.reset(id);
  }
}
