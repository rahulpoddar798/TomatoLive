import { ApiProperty } from '@nestjs/swagger';
import { actorRole } from '../database/schema.js';
import { Type } from 'class-transformer';
import {
  IsDefined,
  IsEmail,
  IsInt,
  IsNumber,
  IsObject,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class LoginRequest {
  @ApiProperty({ format: 'email', maxLength: 254 })
  @IsEmail()
  @MaxLength(254)
  email!: string;
  @ApiProperty({
    format: 'password',
    writeOnly: true,
    minLength: 1,
    maxLength: 256,
  })
  @IsString()
  @Length(1, 256)
  password!: string;
}

export class Coordinates {
  @IsNumber()
  @ApiProperty({ minimum: -90, maximum: 90 })
  @Min(-90)
  @Max(90)
  lat!: number;
  @IsNumber()
  @ApiProperty({ minimum: -180, maximum: 180 })
  @Min(-180)
  @Max(180)
  lng!: number;
}

export class ActorRequest {
  @ApiProperty({ type: 'integer', minimum: 0, maximum: 5000 })
  @IsInt()
  @Min(0)
  @Max(5000)
  riders!: number;
  @ApiProperty({ type: 'integer', minimum: 0, maximum: 5000 })
  @IsInt()
  @Min(0)
  @Max(5000)
  restaurants!: number;
  @ApiProperty({ type: 'integer', minimum: 0, maximum: 5000 })
  @IsInt()
  @Min(0)
  @Max(5000)
  customers!: number;
  @ApiProperty({ type: Coordinates })
  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => Coordinates)
  near!: Coordinates;
  @ApiProperty({ type: 'integer', minimum: 1, maximum: 20 })
  @IsInt()
  @Min(1)
  @Max(20)
  rider_capacity!: number;
}
export class Identity {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: actorRole.enumValues }) role!: string;
}
export class LoginResponse extends Identity {
  @ApiProperty() token!: string;
}
export class RiderProfile {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: 'integer' }) capacity!: number;
}
class Fixture {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() token!: string;
}
class RiderFixture extends Fixture {
  @ApiProperty({ type: 'integer' }) capacity!: number;
}
export class ActorResponse {
  @ApiProperty({ type: [RiderFixture] }) riders!: RiderFixture[];
  @ApiProperty({ type: [Fixture] }) restaurants!: Fixture[];
  @ApiProperty({ type: [Fixture] }) customers!: Fixture[];
}
