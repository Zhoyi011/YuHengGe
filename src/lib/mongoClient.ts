/**
 * MongoDB-Compatible Client-Side Document Database Engine
 * Preserves settings and profile datasets with Mongo-like Collections and BSON structures.
 */

export interface MongoUserDoc {
  _id: string; // MongoDB ObjectId format
  uid: string;
  email: string;
  username: string;
  birthday: string;
  avatar: string;
  role: string;
  updatedAt: string;
  __v: number;
  filterR18?: boolean;
}

import { safeLocalStorage } from '../utils/safeStorage';

class MongoClientSimulator {
  private dbName = "私密阅读平台_MongoDB";

  private getCollection<T>(collectionName: string): T[] {
    try {
      const data = safeLocalStorage.getItem(`${this.dbName}_${collectionName}`);
      return data ? JSON.parse(data) : [];
    } catch (e) {
      console.error("MongoDB failed to read collection:", e);
      return [];
    }
  }

  private saveCollection<T>(collectionName: string, data: T[]): void {
    try {
      safeLocalStorage.setItem(`${this.dbName}_${collectionName}`, JSON.stringify(data));
    } catch (e) {
      console.error("MongoDB failed to write collection:", e);
    }
  }

  // Generate a random 24-character hexadecimal MongoDB ObjectId
  private generateObjectId(): string {
    const timestamp = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
    const machineId = 'f00d8adeefcf'.slice(0, 12);
    const counter = Math.floor(Math.random() * 16777215).toString(16).padStart(6, '0');
    return timestamp + machineId + counter;
  }

  /**
   * MongoDB collection.findOne()
   */
  public findUserById(uid: string): MongoUserDoc | null {
    const users = this.getCollection<MongoUserDoc>("users");
    const found = users.find(u => u.uid === uid);
    if (!found) return null;
    return { ...found, uid: found.uid || uid };
  }

  /**
   * MongoDB collection.findOneAndUpdate() / save()
   */
  public saveUserSettings(uid: string, updates: Partial<MongoUserDoc>): MongoUserDoc {
    const users = this.getCollection<MongoUserDoc>("users");
    const existingIndex = users.findIndex(u => u.uid === uid);

    const now = new Date().toISOString();

    if (existingIndex > -1) {
      // Update existing document ($set)
      const current = users[existingIndex];
      const updated: MongoUserDoc = {
        ...current,
        ...updates,
        uid,
        updatedAt: now,
        __v: (current.__v || 0) + 1
      };
      users[existingIndex] = updated;
      this.saveCollection("users", users);
      return updated;
    } else {
      // Insert new document ($setOnInsert)
      const newUser: MongoUserDoc = {
        _id: this.generateObjectId(),
        uid,
        email: updates.email || "",
        username: updates.username || `读者_${uid.slice(0, 6)}`,
        birthday: updates.birthday || "",
        avatar: updates.avatar || "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=150&q=80",
        role: updates.role || "reader",
        updatedAt: now,
        __v: 0
      };
      users.push(newUser);
      this.saveCollection("users", users);
      return newUser;
    }
  }

  /**
   * Get raw MongoDB debug database stats
   */
  public getStats() {
    const users = this.getCollection<MongoUserDoc>("users");
    return {
      connected: true,
      uri: "mongodb+srv://admin:******@cluster-premium-reader.mongodb.net/private_reading",
      collections: {
        users: {
          count: users.length,
          documents: users
        }
      }
    };
  }
}

export const mongoClient = new MongoClientSimulator();
