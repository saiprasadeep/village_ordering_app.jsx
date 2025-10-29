import React, { useState, useEffect } from 'react';
import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, signInWithCustomToken, onAuthStateChanged } from 'firebase/auth';
import { getFirestore, doc, setDoc, onSnapshot, collection, query, addDoc, serverTimestamp, deleteDoc } from 'firebase/firestore';

// --- Global Firebase Variables (Provided by Canvas Environment) ---
const appId = typeof __app_id !== 'undefined' ? __app_id : 'default-app-id';
const firebaseConfig = typeof __firebase_config !== 'undefined' ? JSON.parse(__firebase_config) : null;
const initialAuthToken = typeof __initial_auth_token !== 'undefined' ? __initial_auth_token : null;
// -----------------------------------------------------------------

// IMPORTANT FIX: Removed the global ADMIN_USER_ID definition to prevent the Firebase initialization error.
// The admin status is now determined dynamically inside the component's useEffect hook.

// Initial Product Data (Simulated local village products)
const initialProducts = [
    { id: '1', name: "Fresh Farm Eggs (Dozen)", price: 70, unit: "doz", description: "Straight from the local poultry farm. High quality.", icon: "🥚" },
    { id: '2', name: "Organic Jowar Flour (1kg)", price: 95, unit: "kg", description: "Stone-ground local grain, high in fiber.", icon: "🍚" },
    { id: '3', name: "Seasonal Mangoes (Alphonso)", price: 150, unit: "3 pcs", description: "Hand-picked, sweet and ripe.", icon: "🥭" },
    { id: '4', name: "Handmade Bamboo Basket", price: 200, unit: "pc", description: "Woven by local artisans, sturdy.", icon: "🧺" },
    { id: '5', name: "Homemade A2 Cow Ghee (500g)", price: 350, unit: "jar", description: "Pure desi ghee, made using Bilona method.", icon: "🧈" },
    { id: '6', name: "Local Honey (250g)", price: 120, unit: "bottle", description: "Unprocessed, natural forest honey.", icon: "🍯" },
];

// --- CORE UTILITIES ---

// Utility to safely retrieve collection path for a user's private data (for cart)
const getUserCollectionPath = (userId, collectionName) => {
    return `artifacts/${appId}/users/${userId}/${collectionName}`;
};

// Utility to retrieve collection path for public data (for orders and config)
const getPublicCollectionPath = (collectionName) => {
    return `artifacts/${appId}/public/data/${collectionName}`;
};

// --- MAIN APPLICATION COMPONENT ---

const App = () => {
    // Firebase State
    const [db, setDb] = useState(null);
    const [auth, setAuth] = useState(null);
    const [userId, setUserId] = useState(null);
    const [isAuthReady, setIsAuthReady] = useState(false);
    // State to store the ID retrieved from Firestore's public config
    const [adminReferenceId, setAdminReferenceId] = useState(null); 
    
    // Check if current user is the admin (safe check after data loads)
    const isAdmin = userId && adminReferenceId && userId === adminReferenceId; 

    // App State
    const [products] = useState(initialProducts);
    const [cart, setCart] = useState([]);
    const [orders, setOrders] = useState([]); // State for admin view
    const [view, setView] = useState('catalog'); // 'catalog', 'cart', 'checkout', 'orders', 'admin'
    const [loading, setLoading] = useState(true);
    const [message, setMessage] = useState('');

    // --- FIREBASE INITIALIZATION & AUTHENTICATION (Includes Dynamic Admin Setup) ---
    useEffect(() => {
        if (!firebaseConfig) {
            console.error("Firebase config is missing.");
            return;
        }

        try {
            // 1. Initialize Firebase services
            const app = initializeApp(firebaseConfig);
            const firestore = getFirestore(app);
            const firebaseAuth = getAuth(app);
            
            setDb(firestore);
            setAuth(firebaseAuth);

            // Document reference for saving/fetching the single Admin ID
            const configDocRef = doc(firestore, getPublicCollectionPath('app_config'), 'admin');

            // 2. Authentication Listener
            const unsubscribeAuth = onAuthStateChanged(firebaseAuth, async (user) => {
                let currentUserId = null;
                if (user) {
                    currentUserId = user.uid;
                } else if (!user && !initialAuthToken) {
                    // Sign in anonymously if no token is provided
                    const anonUser = await signInAnonymously(firebaseAuth);
                    currentUserId = anonUser.user.uid;
                } else if (initialAuthToken) {
                    // Use custom token if provided
                    try {
                        const tokenUser = await signInWithCustomToken(firebaseAuth, initialAuthToken);
                        currentUserId = tokenUser.user.uid;
                    } catch (error) {
                        console.error("Error signing in with custom token. Signing in anonymously.", error);
                        const anonUser = await signInAnonymously(firebaseAuth);
                        currentUserId = anonUser.user.uid;
                    }
                }
                setUserId(currentUserId);
                
                // 3. ADMIN SETUP LOGIC (Runs after authentication is complete)
                
                // Listen to the public admin configuration document
                const unsubscribeAdmin = onSnapshot(configDocRef, async (docSnapshot) => {
                    if (docSnapshot.exists()) {
                        // Admin ID is already set
                        setAdminReferenceId(docSnapshot.data().adminId);
                    } else if (currentUserId) {
                        // No admin set yet (first run); assign current user as admin and save it.
                        console.log("No admin set. Assigning current user as admin.");
                        await setDoc(configDocRef, { adminId: currentUserId, setAt: serverTimestamp() });
                        setAdminReferenceId(currentUserId);
                    }
                    setIsAuthReady(true);
                    setLoading(false);
                }, (error) => {
                    console.error("Error setting up admin check:", error);
                    setIsAuthReady(true);
                    setLoading(false);
                });
                
                // Cleanup function for the admin listener
                return () => unsubscribeAdmin();
            });
            
            // Cleanup function for the auth listener
            return () => unsubscribeAuth();
            
        } catch (e) {
            console.error("Error initializing Firebase:", e);
            setMessage("Error initializing the app. Check console for details.");
            setLoading(false);
        }
    }, []);

    // --- CART DATA SUBSCRIPTION ---
    useEffect(() => {
        if (!db || !isAuthReady || !userId) return;

        // Reference to the user's shopping cart document
        const cartDocRef = doc(db, getUserCollectionPath(userId, 'village_carts'), 'activeCart');

        // Set up real-time listener for the cart
        const unsubscribe = onSnapshot(cartDocRef, (docSnapshot) => {
            if (docSnapshot.exists()) {
                const data = docSnapshot.data();
                setCart(data.items || []);
            } else {
                setCart([]); // Cart document doesn't exist yet
            }
        }, (error) => {
            console.error("Error listening to cart changes:", error);
            setMessage("Error loading cart data.");
        });

        // Clean up the listener on unmount
        return () => unsubscribe();
    }, [db, isAuthReady, userId]);
    
    // --- ADMIN ORDER DATA SUBSCRIPTION (Only run for admin user) ---
    useEffect(() => {
        if (!db || !isAuthReady || !isAdmin) return;
        
        // Reference to the PUBLIC orders collection
        const ordersCollectionRef = collection(db, getPublicCollectionPath('village_orders'));

        // Set up real-time listener for all orders
        const unsubscribe = onSnapshot(ordersCollectionRef, (snapshot) => {
            const fetchedOrders = [];
            snapshot.forEach(doc => {
                fetchedOrders.push({ id: doc.id, ...doc.data() });
            });
            // Sort by orderPlacedAt descending (newest first)
            fetchedOrders.sort((a, b) => (b.orderPlacedAt?.toMillis() || 0) - (a.orderPlacedAt?.toMillis() || 0));
            setOrders(fetchedOrders);
        }, (error) => {
            console.error("Error listening to public orders:", error);
            setMessage("Admin: Error loading orders data.");
        });

        return () => unsubscribe();
    }, [db, isAuthReady, isAdmin]);


    // --- CART ACTIONS (Firestore Write Operations) ---

    const updateCartInFirestore = async (newCartItems) => {
        if (!db || !userId) return;

        const cartDocRef = doc(db, getUserCollectionPath(userId, 'village_carts'), 'activeCart');
        try {
            await setDoc(cartDocRef, {
                userId,
                items: newCartItems,
                updatedAt: serverTimestamp()
            });
        } catch (error) {
            console.error("Error updating cart:", error);
            setMessage("Failed to update cart. Please check your connection.");
        }
    };

    const handleAddToCart = (product) => {
        const existingItemIndex = cart.findIndex(item => item.id === product.id);
        let newCart;

        if (existingItemIndex > -1) {
            // Item exists, increase quantity
            newCart = cart.map((item, index) =>
                index === existingItemIndex
                    ? { ...item, quantity: item.quantity + 1 }
                    : item
            );
        } else {
            // Item is new, add it
            newCart = [...cart, { ...product, quantity: 1 }];
        }
        updateCartInFirestore(newCart);
    };

    const handleUpdateQuantity = (productId, change) => {
        let newCart = cart.map(item =>
            item.id === productId
                ? { ...item, quantity: Math.max(0, item.quantity + change) }
                : item
        ).filter(item => item.quantity > 0);

        updateCartInFirestore(newCart);
    };

    const handlePlaceOrder = async (deliveryDetails) => {
        if (!db || !userId || cart.length === 0) return;

        setLoading(true);
        try {
            // 1. Save the order to the PUBLIC 'village_orders' collection
            const ordersCollectionRef = collection(db, getPublicCollectionPath('village_orders'));
            await addDoc(ordersCollectionRef, {
                userId,
                items: cart,
                total: cart.reduce((acc, item) => acc + (item.price * item.quantity), 0),
                status: 'Pending',
                deliveryDetails: deliveryDetails, 
                orderPlacedAt: serverTimestamp()
            });

            // 2. Clear the active cart
            const cartDocRef = doc(db, getUserCollectionPath(userId, 'village_carts'), 'activeCart');
            await deleteDoc(cartDocRef); 

            // 3. Navigate and show success message
            setCart([]);
            setMessage("Order placed successfully! We will contact you shortly for confirmation.");
            setView('orders');

        } catch (error) {
            console.error("Error placing order:", error);
            setMessage("An error occurred while placing the order.");
        } finally {
            setLoading(false);
        }
    };

    const handleUpdateOrderStatus = async (orderId, newStatus) => {
        if (!db || !isAdmin) return;

        try {
            const orderDocRef = doc(db, getPublicCollectionPath('village_orders'), orderId);
            await setDoc(orderDocRef, { status: newStatus }, { merge: true });
            setMessage(`Order ${orderId.substring(0, 4)} status updated to ${newStatus}.`);
        } catch (error) {
            console.error("Error updating order status:", error);
            setMessage("Admin: Failed to update order status.");
        }
    };

    // --- VIEWS / COMPONENTS ---

    const ProductCard = ({ product }) => (
        // Updated styling: Teal border on hover, smoother shadow
        <div className="bg-white p-4 rounded-xl shadow-lg border border-gray-100 flex flex-col justify-between transform hover:shadow-xl hover:border-teal-300 transition duration-300">
            <div className='flex items-center space-x-3 mb-3'>
                <span className="text-3xl">{product.icon}</span>
                <h3 className="text-lg font-bold text-gray-800">{product.name}</h3>
            </div>
            <p className="text-sm text-gray-500 mb-2">{product.description}</p>
            <div className='flex justify-between items-center mt-auto pt-3 border-t border-gray-100'>
                {/* Updated price color to Emerald for a fresh look */}
                <span className="text-xl font-extrabold text-emerald-600">₹{product.price} / {product.unit}</span>
                <button
                    onClick={() => handleAddToCart(product)}
                    // Updated button color to Teal
                    className="flex items-center space-x-1 px-4 py-1.5 bg-teal-600 text-white text-sm font-medium rounded-full shadow-md hover:bg-teal-700 transition duration-150 transform hover:scale-105"
                    disabled={loading}
                >
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                    </svg>
                    <span>Add</span>
                </button>
            </div>
        </div>
    );

    const CartView = () => {
        const total = cart.reduce((acc, item) => acc + (item.price * item.quantity), 0);

        return (
            <div className="space-y-6">
                <h2 className="text-3xl font-bold text-gray-800">Your Basket ({cart.length} items)</h2>

                {cart.length === 0 ? (
                    <div className="text-center p-10 bg-white rounded-xl shadow-lg">
                        <p className="text-gray-500 text-lg">Your cart is empty. Start adding items from the catalog!</p>
                        {/* Updated button color to Emerald */}
                        <button onClick={() => setView('catalog')} className="mt-4 px-6 py-2 bg-emerald-500 text-white rounded-lg shadow hover:bg-emerald-600 transition">
                            Browse Products
                        </button>
                    </div>
                ) : (
                    <>
                        <div className="space-y-4">
                            {cart.map(item => (
                                <div key={item.id} className="bg-white p-4 rounded-xl shadow-md border border-gray-100 flex items-center justify-between transition duration-200 hover:shadow-lg">
                                    <div className="flex items-center space-x-4">
                                        <span className="text-2xl">{item.icon}</span>
                                        <div>
                                            <p className="font-semibold text-gray-800">{item.name}</p>
                                            <p className="text-sm text-gray-500">₹{item.price.toFixed(2)} x {item.quantity}</p>
                                        </div>
                                    </div>
                                    <div className="flex items-center space-x-3">
                                        <button
                                            onClick={() => handleUpdateQuantity(item.id, -1)}
                                            // Updated button color to Teal
                                            className="p-1 w-8 h-8 flex items-center justify-center text-teal-600 border border-teal-300 rounded-full hover:bg-teal-50 transition"
                                            disabled={loading}
                                        >
                                            -
                                        </button>
                                        <span className="font-medium w-4 text-center">{item.quantity}</span>
                                        <button
                                            onClick={() => handleUpdateQuantity(item.id, 1)}
                                            // Updated button color to Teal
                                            className="p-1 w-8 h-8 flex items-center justify-center text-white bg-teal-600 rounded-full hover:bg-teal-700 transition"
                                            disabled={loading}
                                        >
                                            +
                                        </button>
                                    </div>
                                    {/* Updated total text color to Teal */}
                                    <div className="font-bold text-lg text-teal-700 w-20 text-right">
                                        ₹{(item.price * item.quantity).toFixed(2)}
                                    </div>
                                </div>
                            ))}
                        </div>

                        {/* Summary Card - Updated background and text colors */}
                        <div className="bg-teal-50 p-6 rounded-xl shadow-inner border-t-2 border-teal-300">
                            <div className="flex justify-between items-center text-2xl font-extrabold text-teal-800">
                                <span>Total Payable (Excl. Delivery)</span>
                                <span>₹{total.toFixed(2)}</span>
                            </div>
                            <p className="text-sm text-gray-500 mt-2">* Delivery charges will be confirmed by the local vendor.</p>
                            <button
                                onClick={() => setView('checkout')}
                                // Updated button color to Emerald (Success/Action color)
                                className="w-full mt-5 px-6 py-3 bg-emerald-600 text-white font-semibold rounded-lg shadow-xl hover:bg-emerald-700 transition duration-200 disabled:opacity-50 transform hover:scale-[1.01]"
                                disabled={loading || cart.length === 0}
                            >
                                Proceed to Checkout
                            </button>
                        </div>
                    </>
                )}
            </div>
        );
    };

    const CheckoutView = () => {
        const [address, setAddress] = useState('');
        const [phone, setPhone] = useState('');
        const [landmark, setLandmark] = useState('');

        const handleSubmit = (e) => {
            e.preventDefault();
            if (cart.length === 0) {
                setMessage("Your cart is empty!");
                setView('catalog');
                return;
            }
            if (!address || !phone) {
                setMessage("Please provide your delivery address and phone number.");
                return;
            }
            
            const deliveryDetails = { address, phone, landmark }; // Package up all delivery info
            handlePlaceOrder(deliveryDetails);
        };

        return (
            <div className="bg-white p-8 rounded-xl shadow-2xl space-y-6 max-w-lg mx-auto">
                <h2 className="text-3xl font-bold text-gray-800 mb-4">Confirm Order & Delivery</h2>

                <form onSubmit={handleSubmit} className="space-y-4">
                    <div>
                        <label htmlFor="address" className="block text-sm font-medium text-gray-700 mb-1">Full Delivery Address</label>
                        <textarea
                            id="address"
                            value={address}
                            onChange={(e) => setAddress(e.target.value)}
                            required
                            rows="3"
                            // Updated focus ring to Teal
                            className="w-full p-3 border border-gray-300 rounded-lg focus:ring-teal-500 focus:border-teal-500 transition duration-150"
                            placeholder="House No, Street, Village Name, Pincode"
                        />
                    </div>
                    <div> 
                        <label htmlFor="landmark" className="block text-sm font-medium text-gray-700 mb-1">Nearest Landmark (Helpful for delivery)</label>
                        <input
                            type="text"
                            id="landmark"
                            value={landmark}
                            onChange={(e) => setLandmark(e.target.value)}
                            // Updated focus ring to Teal
                            className="w-full p-3 border border-gray-300 rounded-lg focus:ring-teal-500 focus:border-teal-500 transition duration-150"
                            placeholder="e.g., Near water tank or Banyan tree"
                        />
                    </div>
                    <div>
                        <label htmlFor="phone" className="block text-sm font-medium text-gray-700 mb-1">Contact Phone Number</label>
                        <input
                            type="tel"
                            id="phone"
                            value={phone}
                            onChange={(e) => setPhone(e.target.value)}
                            required
                            // Updated focus ring to Teal
                            className="w-full p-3 border border-gray-300 rounded-lg focus:ring-teal-500 focus:border-teal-500 transition duration-150"
                            placeholder="e.g., 9876543210"
                        />
                    </div>

                    <div className="bg-yellow-50 p-4 rounded-lg border border-yellow-200">
                        <p className="font-semibold text-yellow-800">Payment on Delivery</p>
                        <p className="text-sm text-yellow-700">For village quick delivery, all orders are currently Cash on Delivery (COD).</p>
                    </div>

                    <button
                        type="submit"
                        // Updated button color to Teal
                        className="w-full px-6 py-3 bg-teal-600 text-white font-semibold rounded-lg shadow-lg hover:bg-teal-700 transition duration-200 disabled:opacity-50 transform hover:scale-[1.01]"
                        disabled={loading || cart.length === 0}
                    >
                        {loading ? 'Processing...' : `Place Order (Total: ₹${cart.reduce((acc, item) => acc + (item.price * item.quantity), 0).toFixed(2)})`}
                    </button>
                </form>

                {/* Updated text color to Teal */}
                <button onClick={() => setView('cart')} className="w-full text-sm text-gray-500 hover:text-teal-600 transition mt-3">
                    &larr; Back to Cart
                </button>
            </div>
        );
    };

    const AdminOrdersView = () => {
        const OrderCard = ({ order }) => {
            const date = order.orderPlacedAt ? new Date(order.orderPlacedAt.toDate()).toLocaleString() : 'N/A';
            const statusColor = {
                'Pending': 'bg-red-100 text-red-800 border-red-300',
                'Processing': 'bg-yellow-100 text-yellow-800 border-yellow-300',
                'Delivered': 'bg-emerald-100 text-emerald-800 border-emerald-300',
            }[order.status] || 'bg-gray-100 text-gray-800 border-gray-300';
            
            return (
                <div className="bg-white p-6 rounded-xl shadow-lg border-l-4 border-teal-500 space-y-3">
                    <div className="flex justify-between items-start">
                        <h3 className="font-extrabold text-xl text-gray-900">Order ID: {order.id.substring(0, 8)}...</h3>
                        <span className={`px-3 py-1 text-xs font-semibold rounded-full border ${statusColor}`}>
                            {order.status}
                        </span>
                    </div>
                    
                    <div className='text-sm text-gray-600'>
                        <p>Total: <span className='font-bold text-teal-700'>₹{order.total.toFixed(2)}</span></p>
                        <p>Placed: {date}</p>
                        <p className='break-words'>Customer ID: {order.userId.substring(0, 8)}...</p>
                    </div>

                    <div className="bg-gray-50 p-3 rounded-lg border border-gray-200 text-sm">
                        <p className='font-semibold text-gray-800 mb-1'>Delivery Details:</p>
                        <p>Phone: {order.deliveryDetails.phone}</p>
                        <p>Landmark: {order.deliveryDetails.landmark || 'None Provided'}</p>
                        <p>Address: {order.deliveryDetails.address}</p>
                    </div>

                    <div className="border-t pt-3 space-y-2">
                        <p className='font-semibold text-gray-800'>Items Ordered:</p>
                        <ul className='text-sm list-disc pl-5'>
                            {order.items.map((item, index) => (
                                <li key={index} className='text-gray-700'>{item.name} x {item.quantity} (@ ₹{item.price})</li>
                            ))}
                        </ul>
                    </div>
                    
                    <div className='border-t pt-3 flex space-x-2'>
                        <select 
                            className='w-full p-2 border border-gray-300 rounded-lg text-sm focus:ring-teal-500 focus:border-teal-500'
                            value={order.status}
                            onChange={(e) => handleUpdateOrderStatus(order.id, e.target.value)}
                        >
                            <option value="Pending">Pending</option>
                            <option value="Processing">Processing</option>
                            <option value="Delivered">Delivered</option>
                        </select>
                    </div>
                </div>
            );
        };

        return (
            <div className="space-y-6">
                <h2 className="text-3xl font-bold text-teal-800 border-b-2 border-teal-300 pb-2 mb-4">
                    <span className="text-4xl align-middle mr-2">👑</span>Admin Dashboard: New Orders ({orders.length})
                </h2>

                {orders.length === 0 ? (
                    <div className="text-center p-10 bg-white rounded-xl shadow-lg">
                        <p className="text-gray-500 text-lg">No new orders placed yet.</p>
                        <p className="text-sm text-gray-400 mt-2">Share the app link with customers to start receiving orders!</p>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {orders.map(order => <OrderCard key={order.id} order={order} />)}
                    </div>
                )}
            </div>
        );
    };

    // --- MAIN RENDER LOGIC ---

    if (!isAuthReady) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-gray-50">
                <p className="text-lg text-gray-600">Initializing secure connection...</p>
            </div>
        );
    }

    // Determine the main content view
    const ContentView = () => {
        switch (view) {
            case 'cart':
                return <CartView />;
            case 'checkout':
                return <CheckoutView />;
            case 'orders':
                // Customers see the Order Placed success message
                if (!isAdmin) {
                    return (
                        <div className="text-center p-10 bg-emerald-50 rounded-xl shadow-lg border border-emerald-300">
                            <span className="text-6xl mb-4 block text-emerald-500">✅</span>
                            <h2 className="text-3xl font-bold text-emerald-800">Order Placed!</h2>
                            <p className="text-lg text-emerald-700 mt-2">Your order is being processed by the local vendor. They will call you on the provided number for confirmation and estimated delivery time.</p>
                            <button onClick={() => setView('catalog')} className="mt-6 px-6 py-2 bg-teal-600 text-white rounded-lg shadow hover:bg-teal-700 transition">
                                Continue Shopping
                            </button>
                        </div>
                    );
                }
                // Admin sees the Admin View when 'orders' is selected
                return <AdminOrdersView />;
            case 'admin':
                return <AdminOrdersView />;
            case 'catalog':
            default:
                return (
                    <div className="space-y-6">
                        <h2 className="text-3xl font-bold text-gray-800 border-b-2 border-teal-300 pb-2 mb-4">Local Village Essentials</h2>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {products.map(p => <ProductCard key={p.id} product={p} />)}
                        </div>
                    </div>
                );
        }
    };


    return (
        <div className="min-h-screen antialiased bg-gray-50">
            {/* Notification/Message Alert - Updated colors */}
            {message && (
                <div className="fixed top-0 left-1/2 -translate-x-1/2 mt-4 z-50 p-3 bg-teal-100 border border-teal-400 text-teal-700 rounded-lg shadow-xl" role="alert">
                    <p className="font-medium">{message}</p>
                    <button onClick={() => setMessage('')} className="absolute top-1 right-2 text-teal-500 hover:text-teal-800">×</button>
                </div>
            )}

            {/* Header */}
            <header className="bg-white shadow-lg sticky top-0 z-10">
                <div className="max-w-4xl mx-auto px-4 py-3 flex justify-between items-center">
                    {/* Updated text color to Emerald (for a natural/market feel) */}
                    <h1 className="text-2xl font-extrabold text-emerald-700">
                        <span className="text-3xl align-middle mr-2">🛵</span>Village Quick-Mart 
                    </h1>
                    <div className="flex space-x-4 items-center">
                        <button
                            onClick={() => setView('catalog')}
                            // Updated color to Teal
                            className={`p-2 rounded-full transition duration-150 ${view === 'catalog' ? 'bg-teal-500 text-white shadow-lg' : 'text-gray-600 hover:bg-teal-50 hover:text-teal-700'}`}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M3 10h18M3 14h18m-9-4v8m-7 0h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
                            </svg>
                        </button>
                        {isAdmin && (
                            <button
                                onClick={() => setView('admin')}
                                // Admin button style
                                className={`p-2 rounded-full transition duration-150 ${view === 'admin' ? 'bg-red-500 text-white shadow-lg' : 'text-gray-600 hover:bg-red-50 hover:text-red-700'}`}
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M17 14v6m-3-3h6M7 13h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v6a2 2 0 002 2z" />
                                </svg>
                            </button>
                        )}
                        <button
                            onClick={() => setView('cart')}
                            // Updated color to Teal
                            className={`p-2 rounded-full relative transition duration-150 ${view === 'cart' || view === 'checkout' ? 'bg-teal-500 text-white shadow-lg' : 'text-gray-600 hover:bg-teal-50 hover:text-teal-700'}`}
                        >
                            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
                            </svg>
                            {cart.length > 0 && (
                                <span className="absolute top-0 right-0 inline-flex items-center justify-center px-2 py-1 text-xs font-bold leading-none text-red-100 transform translate-x-1/2 -translate-y-1/2 bg-red-600 rounded-full">{cart.length}</span>
                            )}
                        </button>
                    </div>
                </div>
            </header>

            <main className="max-w-4xl mx-auto p-4 sm:p-6 pb-20">
                {/* User ID Display */}
                <div className="text-sm text-center text-gray-500 p-2 bg-gray-100 rounded-lg mb-6 break-words shadow-inner">
                    Your unique User ID: <span className="font-mono text-gray-700 text-xs">{userId}</span>
                    {isAdmin && <span className="text-red-600 ml-2 font-bold">(ADMIN)</span>}
                </div>

                {/* Content based on view state */}
                <ContentView />
            </main>

            {/* Floating Cart Button (visible on catalog/orders view) - Made bolder */}
            {view !== 'cart' && view !== 'checkout' && cart.length > 0 && !isAdmin && (
                <div className="fixed bottom-4 right-4 z-20">
                    <button
                        onClick={() => setView('cart')}
                        className="flex items-center justify-center p-4 bg-red-600 text-white rounded-full shadow-2xl hover:bg-red-700 transition duration-150 transform hover:scale-110 ring-4 ring-red-300"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                            <path strokeLinecap="round" strokeLinejoin="round" d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
                        </svg>
                        <span className="font-bold text-lg">
                            Go to Cart ({cart.length})
                        </span>
                    </button>
                </div>
            )}
        </div>
    );
};

export default App;
