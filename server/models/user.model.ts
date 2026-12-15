import mongoose, { Schema, Document } from 'mongoose'

export interface IUser extends Document {
    name: string
    password: string
    role: string
    phone: string
    email?: string
    twoFactorSecret?: string
    twoFactorEnabled?: boolean
    tokenVersion: number
    createdAt: Date
    updatedAt: Date
}

function sanitizeUserDoc(_doc: any, ret: any) {
    delete ret.password
    delete ret.twoFactorSecret
    delete ret.tokenVersion
    return ret
}

const UserSchema = new Schema<IUser>({
    name: { type: String, required: true, trim: true },
    password: { type: String, required: true, select: false },
    role: { type: String, default: 'Пользователь' },
    phone: { type: String, required: true, trim: true },
    twoFactorSecret: { type: String, select: false },
    twoFactorEnabled: { type: Boolean, default: false },
    tokenVersion: { type: Number, default: 0 }
}, {
    timestamps: true,
    collection: 'users',
    toJSON: { transform: sanitizeUserDoc },
    toObject: { transform: sanitizeUserDoc }
})

export const User: mongoose.Model<IUser> =
    (mongoose.models.User as mongoose.Model<IUser>) || mongoose.model<IUser>('User', UserSchema)

export default User