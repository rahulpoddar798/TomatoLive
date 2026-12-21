import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  Equals,
  IsInt,
  IsObject,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

class PaymentData {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  order_id!: string;
  @ApiProperty({
    type: 'integer',
    minimum: 1,
    maximum: 2147483647,
    description: 'Order total in minor units',
  })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  amount!: number;
}
export class PaymentEvent {
  @ApiProperty({ minLength: 1, maxLength: 255 })
  @IsString()
  @MaxLength(255)
  @Matches(/^(?!.*[\p{Cc}\p{Cs}])\S+$/u)
  id!: string;
  @ApiProperty({ enum: ['payment.succeeded'] })
  @Equals('payment.succeeded')
  type!: 'payment.succeeded';
  @ApiProperty({ type: PaymentData })
  @IsObject()
  @ValidateNested()
  @Type(() => PaymentData)
  data!: PaymentData;
}
